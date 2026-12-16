// WiFi, SNTP, mDNS, BOOT button, and joining the hub: POST /hello until accepted, then POST /announce (04 §1, §11).
#include "app.h"
#include <ESPmDNS.h>
#include <WiFi.h>
#include <esp_mac.h>
#include <esp_crt_bundle.h>
#include <esp_http_client.h>
#include <esp_sntp.h>
#include "logic/util.h"

String g_device_id, g_mac;
bool g_portal;

static std::atomic<bool> announce_now;
static std::atomic<int> lost_reason;                   // why the link first dropped (wifi_err_reason_t), 0 while up

// Survives esp_restart(), not a power cut.
struct WifiRestart { uint32_t magic; int reason; uint32_t down_s; bool clock_ok; };
static RTC_NOINIT_ATTR WifiRestart restarted;
static const uint32_t kRestartMagic = 0x57694669;

static void restart_for_wifi(uint32_t down_s) {
  bool clock_ok;
  { Lock l; clock_ok = g_core.time_trusted(); }
  restarted = {kRestartMagic, lost_reason.load(), down_s, clock_ok};
  Serial.printf("WiFi gone for %us (reason %d): restarting\n", (unsigned)down_s, restarted.reason);
  delay(200);
  esp_restart();
}

void wifi_restart_boot() {
  if (esp_reset_reason() != ESP_RST_SW || restarted.magic != kRestartMagic) return;
  restarted.magic = 0;
  // The system clock runs on through a software restart. Without this, a board with no clock chip would stop following
  // its schedules until the internet came back.
  if (restarted.clock_ok && time(nullptr) >= TANKCTL_BUILD_UTC) time_set_manual(time(nullptr));
  JsonDocument d;
  d["reason"] = restarted.reason;
  d["down_s"] = restarted.down_s;
  d["restarted"] = true;
  emit_event("wifi_lost", d);
}

static void start_portal() { if (!g_portal) { portal_start(); g_portal = true; } }
static void stop_portal() { if (g_portal) { portal_stop(); g_portal = false; } }

static void on_sntp(timeval*) { time_sntp_synced(); }

static void on_connected() {
  char tz[65] = "UTC0";
  { Lock l; if (g_cfg.rev) strlcpy(tz, g_cfg.tz, sizeof tz); }
  sntp_set_time_sync_notification_cb(on_sntp);
  configTzTime(tz, "pool.ntp.org", "time.google.com");
  MDNS.end();
  String host = "tankctl-" + g_device_id;
  if (MDNS.begin(host.c_str())) {
    MDNS.addService("tankctl", "tcp", 80);
    MDNS.addServiceTxt("tankctl", "tcp", "id", g_device_id.c_str());
    MDNS.addServiceTxt("tankctl", "tcp", "fw", TANKCTL_FW);
    MDNS.addServiceTxt("tankctl", "tcp", "schema", "1");
    MDNS.addServiceTxt("tankctl", "tcp", "api", "1");
    MDNS.addServiceTxt("tankctl", "tcp", "enrolled", store_accepted() ? "1" : "0");
  }
  Serial.printf("WiFi up: http://%s/  (id %s)\n", WiFi.localIP().toString().c_str(), g_device_id.c_str());
}

static void net_task(void*) {
  const NetCfg net = store_net();
  uint64_t down_since = mono_ms(), pressed_at = 0;
  bool up = false, was_up = false, outage_portal = false;               // portal opened only because WiFi was unreachable
  IPAddress ip;
  pinMode(0, INPUT_PULLUP);                            // BOOT button: 5 s = setup portal, 15 s = factory reset
  if (!net.ssid.length()) start_portal();
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) { if (!lost_reason) lost_reason = info.wifi_sta_disconnected.reason; },
               ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  uint32_t ticks = 0;
  for (;;) {
    const uint64_t now = mono_ms();
    if (digitalRead(0) == LOW) { if (!pressed_at) pressed_at = now; }
    else if (pressed_at) {
      if (now - pressed_at >= 15000) { store_factory_reset(); delay(200); esp_restart(); }
      else if (now - pressed_at >= 5000) { start_portal(); outage_portal = false; }
      pressed_at = 0;
    }
    const bool connected = WiFi.status() == WL_CONNECTED;
    if (connected && (!up || WiFi.localIP() != ip)) {
      const bool first = !up;
      up = was_up = true; ip = WiFi.localIP(); lost_reason = 0;
      on_connected();
      if (first) { JsonDocument d; d["rssi"] = WiFi.RSSI(); emit_event("wifi_connected", d); }
      announce_now = true;
      if (outage_portal) { stop_portal(); outage_portal = false; }
    } else if (!connected && up) {
      up = false; down_since = now;
      JsonDocument d;
      d["reason"] = lost_reason.load();
      emit_event("wifi_lost", d);
    }
    if (!connected && net.ssid.length()) {
      if (!g_portal && now - down_since > 90000 && now < 5 * 60000) { start_portal(); outage_portal = true; }   // only around boot
      static uint64_t retry_at;
      if (now > retry_at) { retry_at = now + 30000; if (now - down_since > 20000) WiFi.reconnect(); }
    }
    const bool busy = control_busy() || (g_portal && (!outage_portal || WiFi.softAPgetStationNum() > 0));
    if (tc::wifi_restart_due(was_up, connected, now - down_since, busy)) restart_for_wifi((uint32_t)((now - down_since) / 1000));
    if (g_portal) portal_poll();
    if (++ticks % 40 == 0) ota_poll();                // every 2 s: longer than the control period
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

// ---------------------------------------------------------------- hub
struct Reply { int code; String body; };
static Reply hub_post(const NetCfg& net, const String& path, const String& token, const std::string& body) {
  esp_http_client_config_t c{};
  const String url = net.hub + "/api/v1" + path;
  c.url = url.c_str();
  c.method = HTTP_METHOD_POST;
  c.timeout_ms = 10000;
  c.disable_auto_redirect = true;                      // never hand the token to somewhere else
  if (net.ca.length()) c.cert_pem = net.ca.c_str();    // own CA (e.g. a LAN reverse proxy)
  else c.crt_bundle_attach = esp_crt_bundle_attach;    // public CAs
  esp_http_client_handle_t h = esp_http_client_init(&c);
  Reply r{-1, ""};
  if (!h) return r;
  esp_http_client_set_header(h, "Content-Type", "application/json");
  const String auth = "Bearer " + token;
  if (token.length()) esp_http_client_set_header(h, "Authorization", auth.c_str());
  if (esp_http_client_open(h, body.size()) == ESP_OK && esp_http_client_write(h, body.data(), body.size()) == (int)body.size()) {
    esp_http_client_fetch_headers(h);
    r.code = esp_http_client_get_status_code(h);
    char buf[257];
    const int n = esp_http_client_read_response(h, buf, 256);
    if (n > 0) { buf[n] = 0; r.body = buf; }
  }
  esp_http_client_cleanup(h);
  return r;
}

static void join_task(void*) {
  const NetCfg net = store_net();
  const String token = store_token();
  if (!net.hub.startsWith("https://")) { vTaskDelete(nullptr); return; }
  bool accepted = store_accepted();
  uint64_t next = 0;
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(1000));
    if (WiFi.status() != WL_CONNECTED) continue;
    if (!announce_now.exchange(false) && mono_ms() < next) continue;
    JsonDocument d;
    d["id"] = g_device_id;
    d["ip"] = WiFi.localIP().toString();
    d["port"] = 80;
    if (!accepted) { d["token"] = token; d["mac"] = g_mac; d["fw"] = TANKCTL_FW; }
    std::string body;
    serializeJson(d, body);
    const Reply r = hub_post(net, accepted ? "/announce" : "/hello", accepted ? token : String(), body);
    JsonDocument res;
    deserializeJson(res, r.body);
    const tc::JoinStep s = tc::join_next(accepted, r.code, res["status"] | "");
    Serial.printf("hub %s -> %d, next in %us\n", accepted ? "announce" : "hello", r.code, (unsigned)s.delay_s);
    accepted = s.accepted;
    store_set_accepted(accepted);
    next = mono_ms() + s.delay_s * 1000ull;
  }
}

void net_start() {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);             // from eFuse: valid before WiFi has started
  char b[24];
  snprintf(b, sizeof b, "%02X:%02X:%02X:%02X:%02X:%02X", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  g_mac = b;
  const NetCfg net = store_net();
  snprintf(b, sizeof b, "tank-%02x%02x", mac[4], mac[5]);
  g_device_id = net.id.length() ? net.id : String(b);
  WiFi.setAutoReconnect(true);
  if (net.ssid.length()) WiFi.begin(net.ssid.c_str(), net.pass.c_str());
  store_token();                                       // generated now that the radio is on
  api_start();
  xTaskCreatePinnedToCore(net_task, "net", 6144, nullptr, 5, nullptr, 0);
  xTaskCreatePinnedToCore(join_task, "join", 10240, nullptr, 3, nullptr, 0);
}

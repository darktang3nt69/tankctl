// REST + WebSocket of 04, matching hub/app/conn.py and core/sim/device_sim.py.
#include "app.h"
#include <WiFi.h>
#include <esp_http_server.h>
#include <lwip/sockets.h>
#include <mbedtls/md.h>
#include "logic/canon.h"
#include "logic/util.h"

std::atomic<bool> g_authed_seen;

static httpd_handle_t server;
static String token;

// ---------------------------------------------------------------- WebSocket (04 §8)
struct WsClient { int fd; bool authed; uint64_t since; };
static WsClient clients[4];
static portMUX_TYPE ws_mux = portMUX_INITIALIZER_UNLOCKED;
struct Msg { int fd; std::string* text; };       // fd 0: everyone
static QueueHandle_t ws_q;

static std::string envelope(const char* type, const std::string& data) {
  return std::string("{\"v\":1,\"type\":\"") + type + "\",\"ts\":\"" + iso_utc(time(nullptr)) + "\",\"boot_id\":" + std::to_string(g_boot_id) + ",\"data\":" + data + "}";
}
int ws_clients() {
  int n = 0;
  for (const WsClient& c : clients) n += c.fd && c.authed;
  return n;
}
static void ws_drop(int fd) {
  portENTER_CRITICAL(&ws_mux);
  for (WsClient& c : clients) if (c.fd == fd) c = WsClient{};
  portEXIT_CRITICAL(&ws_mux);
}
static void ws_close(int fd) { ws_drop(fd); httpd_sess_trigger_close(server, fd); }

static void ws_send(int fd, const char* data, size_t len, httpd_ws_type_t type) {
  httpd_ws_frame_t f{};
  f.type = type;
  f.payload = (uint8_t*)data;
  f.len = len;
  if (httpd_ws_send_frame_async(server, fd, &f) != ESP_OK) ws_close(fd);
}

void ws_publish(const char* type, const std::string& data, bool droppable) {
  if (!ws_q || !ws_clients()) return;
  Msg m{0, new std::string(envelope(type, data))};
  if (xQueueSend(ws_q, &m, 0) == pdTRUE) return;
  delete m.text;
  if (!droppable) for (const WsClient& c : clients) if (c.fd) ws_close(c.fd);   // lost an event: make the hub resync
}

void ws_bye(const char* reason) { ws_publish("bye", std::string("{\"reason\":\"") + reason + "\"}", false); }

static void ws_task(void*) {                      // the only sender
  uint64_t ping_at = 0;
  for (;;) {
    Msg m;
    if (xQueueReceive(ws_q, &m, pdMS_TO_TICKS(500)) == pdTRUE) {
      for (const WsClient& c : clients)
        if (c.fd && c.authed && (!m.fd || m.fd == c.fd)) ws_send(c.fd, m.text->data(), m.text->size(), HTTPD_WS_TYPE_TEXT);
      delete m.text;
    }
    const uint64_t now = mono_ms();
    for (const WsClient& c : clients)
      if (c.fd && !c.authed && now - c.since > 3000) {
        const char code[2] = {0x11, 0x31};        // 4401
        ws_send(c.fd, code, 2, HTTPD_WS_TYPE_CLOSE);
        ws_close(c.fd);
      }
    if (now - ping_at >= 15000) { ping_at = now; ws_publish("ping", "{}", true); }
  }
}

static bool token_ok(const char* given) {          // constant time
  const size_t n = token.length();
  if (!n || strlen(given) != n) return false;
  uint8_t diff = 0;
  for (size_t i = 0; i < n; i++) diff |= given[i] ^ token[i];
  return !diff;
}

static void send_hello(int fd) {
  JsonDocument d;
  { Lock l;
    info_json(d["info"].to<JsonObject>());
    JsonObject s = d["state"].to<JsonObject>();
    state_json(s);
    s["net"]["rssi"] = WiFi.RSSI(); s["net"]["ip"] = WiFi.localIP().toString(); s["net"]["ws_clients"] = ws_clients();
  }
  std::string s;
  serializeJson(d, s);
  Msg m{fd, new std::string(envelope("hello", s))};
  if (xQueueSend(ws_q, &m, pdMS_TO_TICKS(100)) != pdTRUE) { delete m.text; ws_close(fd); }
}

// Tracks a new socket; false when all four places are taken.
static bool ws_add(int fd) {
  bool ok = false;
  portENTER_CRITICAL(&ws_mux);
  for (const WsClient& c : clients) ok |= c.fd == fd;
  for (WsClient& c : clients) if (!ok && !c.fd) { c = {fd, false, mono_ms()}; ok = true; }
  portEXIT_CRITICAL(&ws_mux);
  return ok;
}

// 5 failed tokens a minute from one address -> 429 for a minute. REST and the WebSocket share the count.
static struct Fails { uint32_t ip; uint8_t n; uint64_t since; } fails[8];
static uint32_t peer_of(int fd) {
  sockaddr_in6 a{};
  socklen_t len = sizeof a;
  if (getpeername(fd, (sockaddr*)&a, &len)) return 0;
  return a.sin6_family == AF_INET ? ((sockaddr_in*)&a)->sin_addr.s_addr : a.sin6_addr.un.u32_addr[3];
}
static Fails& fails_of(httpd_req_t* r) {
  const uint32_t ip = peer_of(httpd_req_to_sockfd(r));
  const uint64_t now = mono_ms();
  int at = 0;
  for (int i = 0; i < 8; i++) { if (fails[i].ip == ip) { at = i; break; } if (fails[i].since < fails[at].since) at = i; }
  Fails& f = fails[at];
  if (f.ip != ip || now - f.since > 60000) f = {ip, 0, 0};
  return f;
}
static void failed(Fails& f) { if (!f.n++) f.since = mono_ms(); }

static esp_err_t ws_handler(httpd_req_t* r) {
  const int fd = httpd_req_to_sockfd(r);
  if (r->method == HTTP_GET) return ws_add(fd) ? ESP_OK : ESP_FAIL;   // older IDF calls us after the handshake
  httpd_ws_frame_t f{};
  uint8_t buf[257];
  if (httpd_ws_recv_frame(r, &f, 0) != ESP_OK || f.len > 256) { ws_drop(fd); return ESP_FAIL; }
  f.payload = buf;
  if (f.len && httpd_ws_recv_frame(r, &f, f.len) != ESP_OK) { ws_drop(fd); return ESP_FAIL; }
  buf[f.len] = 0;
  if (f.type != HTTPD_WS_TYPE_TEXT) return ESP_OK;
  if (!ws_add(fd)) return ESP_FAIL;                  // IDF 5.5 does not call us for the handshake: first seen here
  for (WsClient& c : clients) if (c.fd == fd && !c.authed) {
    JsonDocument d;
    deserializeJson(d, (const char*)buf);
    Fails& f = fails_of(r);
    if (f.n >= 5 || strcmp(d["op"] | "", "auth") || !token_ok(d["token"] | "")) { failed(f); c.since = 0; return ESP_OK; }   // ws_task closes it with 4401
    c.authed = true;
    g_authed_seen = true;
    send_hello(fd);
  }
  return ESP_OK;
}

// ---------------------------------------------------------------- REST
static const char* status_line(int code) {
  switch (code) {
    case 200: return "200 OK"; case 202: return "202 Accepted"; case 400: return "400 Bad Request"; case 401: return "401 Unauthorized";
    case 404: return "404 Not Found"; case 409: return "409 Conflict"; case 413: return "413 Payload Too Large";
    case 422: return "422 Unprocessable Entity"; case 429: return "429 Too Many Requests"; case 503: return "503 Service Unavailable";
    default: return "500 Internal Server Error";
  }
}
static esp_err_t reply(httpd_req_t* r, int code, const std::string& body) {
  httpd_resp_set_status(r, status_line(code));
  httpd_resp_set_type(r, "application/json");
  httpd_resp_set_hdr(r, "Connection", "close");    // keeps socket slots free for the WebSockets (spike S1)
  return httpd_resp_send(r, body.data(), body.size());
}
static esp_err_t reply(httpd_req_t* r, int code, JsonDocument& d) {
  std::string s;
  serializeJson(d, s);
  return reply(r, code, s);
}
static esp_err_t error(httpd_req_t* r, int code, const char* id, const char* message, JsonDocument* details = nullptr) {
  JsonDocument d;
  d["error"]["code"] = id;
  d["error"]["message"] = message;
  if (details) d["error"]["details"] = *details; else d["error"]["details"].to<JsonObject>();
  return reply(r, code, d);
}

static int authorise(httpd_req_t* r) {             // 0 = ok, else HTTP status
  Fails& f = fails_of(r);
  if (f.n >= 5) return 429;
  char h[80] = "";
  if (httpd_req_get_hdr_value_str(r, "Authorization", h, sizeof h) == ESP_OK && !strncmp(h, "Bearer ", 7) && token_ok(h + 7)) return 0;
  failed(f);
  return 401;
}

// An answer to a request whose body was not read: close, or the server task drains it at the sender's pace.
static esp_err_t refuse(httpd_req_t* r, int code, const char* id, const char* message) {
  const esp_err_t e = error(r, code, id, message);
  return r->content_len ? ESP_FAIL : e;
}

static uint32_t query(httpd_req_t* r, const char* key, uint32_t fallback) {
  char q[128], v[32];
  if (httpd_req_get_url_query_str(r, q, sizeof q) != ESP_OK || httpd_query_key_value(q, key, v, sizeof v) != ESP_OK) return fallback;
  return strtoul(v, nullptr, 10);
}

static uint32_t config_writes[12];
static int config_write_n;

static esp_err_t put_config(httpd_req_t* r, const std::string& body) {
  static tc::DeviceCfg c;                          // too big for the httpd stack; handlers run one at a time
  tc::Errors err;
  const std::string canon = tc::canonical(body.data(), body.size());
  if (canon.empty()) return error(r, 400, "bad_json", "body is not JSON");
  if (!tc::parse_config(canon.data(), canon.size(), c, err)) {
    JsonDocument d;
    JsonArray a = d["errors"].to<JsonArray>();
    for (int i = 0; i < err.n; i++) { JsonObject o = a.add<JsonObject>(); o["pointer"] = (const char*)err.e[i].pointer; o["code"] = (const char*)err.e[i].code; }
    JsonDocument ev; ev["rev"] = c.rev; emit_event("config_rejected", ev);
    return error(r, 422, "validation_failed", "config rejected", &d);
  }
  if (g_device_id != c.id) return error(r, 409, "id_mismatch", "device.id does not match this device");
  const std::string hash = config_hash(canon);
  JsonDocument ok;
  ok["rev"] = c.rev;
  ok["hash"] = (const char*)hash.c_str();
  ok["warnings"].to<JsonArray>();
  if (g_cfg.rev && c.rev == g_cfg.rev && hash == g_cfg_hash) return reply(r, 200, ok);
  if (g_cfg.rev && c.rev <= g_cfg.rev) {
    JsonDocument d; d["current_rev"] = g_cfg.rev; d["current_hash"] = (const char*)g_cfg_hash.c_str();
    return error(r, 409, "stale_rev", "config rev is not newer than the applied one", &d);
  }
  const uint32_t now = mono_ms() / 1000;
  if (config_write_n >= 12 && now - config_writes[config_write_n % 12] < 3600) return error(r, 429, "config_rate_limited", "more than 12 config writes in an hour");
  if (!store_save_config(c, canon)) return error(r, 500, "storage_failed", "could not commit the config to flash");
  config_writes[config_write_n++ % 12] = now;
  apply_config(c, canon, hash);                    // committed first, then applied, then acknowledged
  JsonDocument w; w["rev"] = c.rev; w["hash"] = (const char*)hash.c_str();
  std::string s; serializeJson(w, s);
  ws_publish("config", s, false);
  return reply(r, 200, ok);
}

static esp_err_t relay_route(httpd_req_t* r, const std::string& rest, const std::string& body) {
  const size_t slash = rest.find('/');
  if (slash == std::string::npos) return error(r, 404, "not_found", "no such route");
  const std::string name = rest.substr(0, slash), action = rest.substr(slash + 1);
  const int i = relay_index(name.c_str());
  if (i < 0) return error(r, 404, "unknown_relay", "no such relay");
  if (action == "rearm" && r->method == HTTP_POST) {
    if (!relay_rearm(i)) return error(r, 409, "not_latched", "relay is not latched");
    return reply(r, 200, "{\"rearmed\":true}");
  }
  if (action != "override") return error(r, 404, "not_found", "no such route");
  if (r->method == HTTP_DELETE) return reply(r, 200, override_cancel(i) ? "{\"cancelled\":true}" : "{\"cancelled\":false}");
  if (r->method != HTTP_POST) return error(r, 404, "not_found", "no such route");
  JsonDocument d;
  if (deserializeJson(d, body)) return error(r, 400, "bad_json", "body is not JSON");
  const char* state = d["state"] | "";
  if (strcmp(state, "on") && strcmp(state, "off")) return error(r, 422, "validation_failed", "state must be on or off");
  const long ttl = d["ttl_s"] | 0L;
  if (ttl < 1 || ttl > 86400) return error(r, 422, "validation_failed", "ttl_s must be 1..86400");
  const tankctl::OvRes res = override_set(i, !strcmp(state, "on"), ttl, d["id"] | "", d["source"] | "api", d["rearm"] | false);
  if (res == tankctl::OvRes::Latched) return error(r, 409, "relay_latched", "relay is latched; re-arm first");
  JsonDocument out;
  { Lock l;
    JsonObject relay = out["relay"].to<JsonObject>();
    relay_json(i, relay);
    out["override"] = relay["override"];
  }
  return reply(r, 200, out);
}

static esp_err_t api(httpd_req_t* r) {
  std::string path = r->uri + strlen("/api/v1/");
  path = path.substr(0, path.find('?'));
  const bool get = r->method == HTTP_GET, post = r->method == HTTP_POST;

  if (get && path == "info") {
    static uint64_t window; static int n;
    if (mono_ms() - window > 1000) { window = mono_ms(); n = 0; }
    if (++n > 10) return error(r, 429, "too_many_requests", "slow down");
    JsonDocument d;
    { Lock l; info_json(d.to<JsonObject>()); }
    // The hub sends its token only after this: proof that whoever answers here holds the same one.
    char q[96], nonce[65];
    if (httpd_req_get_url_query_str(r, q, sizeof q) == ESP_OK && httpd_query_key_value(q, "nonce", nonce, sizeof nonce) == ESP_OK && strlen(nonce) >= 16) {
      const std::string msg = std::string("tankctl-proof:") + nonce;
      uint8_t mac[32];
      char hex[65];
      mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t*)token.c_str(), token.length(), (const uint8_t*)msg.data(), msg.size(), mac);
      for (int i = 0; i < 32; i++) snprintf(hex + 2 * i, 3, "%02x", mac[i]);
      d["proof"] = (const char*)hex;
    }
    const esp_err_t e = reply(r, 200, d);
    return r->content_len ? ESP_FAIL : e;                   // an unread body: close, do not drain
  }
  if (const int denied = authorise(r))
    return refuse(r, denied, denied == 429 ? "too_many_requests" : "unauthorized", "bad or missing token");
  g_authed_seen = true;

  const size_t limit = path == "config" ? 6144 : 1024;       // ota carries a URL and a signature, so 1 KB, not 512
  if (r->content_len > limit) return refuse(r, 413, "payload_too_large", "body too large");
  std::string body(r->content_len, 0);
  for (size_t got = 0; got < body.size();) {
    const int n = httpd_req_recv(r, &body[got], body.size() - got);
    if (n <= 0) return ESP_FAIL;
    got += n;
  }

  if (!path.compare(0, 7, "relays/")) return relay_route(r, path.substr(7), body);
  if (path == "state" && get) {
    JsonDocument d;
    { Lock l;
      JsonObject s = d.to<JsonObject>();
      state_json(s);
      s["net"]["rssi"] = WiFi.RSSI(); s["net"]["ip"] = WiFi.localIP().toString(); s["net"]["ws_clients"] = ws_clients();
    }
    return reply(r, 200, d);
  }
  if (path == "config" && get) {
    if (!g_cfg.rev) return error(r, 404, "not_found", "no config");
    return reply(r, 200, "{\"config\":" + g_cfg_json + ",\"rev\":" + std::to_string(g_cfg.rev) + ",\"hash\":\"" + g_cfg_hash + "\"}");
  }
  if (path == "config" && r->method == HTTP_PUT) return put_config(r, body);
  if (path == "history" && get) {
    uint32_t max = query(r, "max", 500);
    if (max > 500) max = 500;
    return reply(r, 200, history_json(query(r, "since", 0), query(r, "until", UINT32_MAX), max));
  }
  if (path == "events" && get) {
    uint32_t max = query(r, "max", 100);
    if (max > 100) max = 100;
    return reply(r, 200, events_json(query(r, "boot_id", 0), query(r, "since_seq", 0), max));
  }
  if (path == "time" && post) {
    JsonDocument d;
    if (deserializeJson(d, body)) return error(r, 400, "bad_json", "body is not JSON");
    const long long utc = d["utc"] | 0LL;                  // seconds since 1970
    if (utc < TANKCTL_BUILD_UTC || utc >= 4102444800LL) return error(r, 422, "validation_failed", "utc must be epoch seconds");
    time_set_manual(utc);
    return reply(r, 200, "{\"ok\":true}");
  }
  if (path == "test" && post) {                              // try wiring before it is saved
    JsonDocument d;
    if (deserializeJson(d, body)) return error(r, 400, "bad_json", "body is not JSON");
    const char* type = d["type"] | "";
    const long gpio = d["gpio"] | -1L;
    int status = 422;
    if (gpio >= 0 && gpio < 40 && !strcmp(type, "relay")) {
      tc::Pin p{};
      p.gpio = gpio;
      p.active_high = !strcmp(d["coil_active"] | "LOW", "HIGH");
      p.nc = !strcmp(d["contact"] | "NO", "NC");
      status = pin_try_relay(p);
    } else if (gpio >= 0 && gpio < 40 && !strcmp(type, "feeder")) {
      const long start = d["start"] | 0L, angle = d["angle"] | 0L, portions = d["portions"] | 1L;
      if (start >= 0 && start <= 179 && angle >= 1 && angle <= 180 && portions >= 1 && portions <= 5)
        status = pin_try_servo({(uint8_t)gpio, (uint8_t)angle, (uint8_t)portions, (uint8_t)start});
    }
    switch (status) {
      case 200: return reply(r, 200, "{\"testing\":true}");
      case 409: return error(r, 409, "pin_in_use", "that pin is already in use; use that item's own test");
      case 429: return error(r, 429, "too_many_requests", "a test or a feed is still running");
      case 503: return error(r, 503, "overloaded", "not enough memory");
      default: return error(r, 422, "validation_failed", "type must be relay or feeder, on an output pin");
    }
  }
  if (path == "feeder" && post) {
    switch (feeder_feed()) {
      case 200: return reply(r, 200, "{\"fed\":true}");
      case 404: return error(r, 404, "no_feeder", "this tank has no feeder configured");
      case 429: return error(r, 429, "too_many_requests", "fed less than 10 s ago");
      default: return error(r, 503, "overloaded", "not enough memory");
    }
  }
  if (path == "reboot" && post) {
    reply(r, 200, "{\"rebooting\":true}");
    ws_bye("reboot");
    delay(500);
    esp_restart();
  }
  if (path == "ota" && post) {
    JsonDocument d;
    if (deserializeJson(d, body)) return error(r, 400, "bad_json", "body is not JSON");
    char force[4] = "";
    httpd_req_get_hdr_value_str(r, "X-Force", force, sizeof force);
    std::string code, message;
    const int status = ota_request(d.as<JsonObjectConst>(), !strcmp(force, "1"), code, message);
    if (status != 202) return error(r, status, code.c_str(), message.c_str());
    return reply(r, 202, "{\"state\":\"downloading\"}");
  }
  if (path == "ota" && get) {
    JsonDocument d;
    ota_status_json(d.to<JsonObject>());
    return reply(r, 200, d);
  }
  if (path == "diag" && get) {
    JsonDocument d;
    d["free_heap"] = ESP.getFreeHeap(); d["min_free_heap"] = ESP.getMinFreeHeap(); d["largest_block"] = ESP.getMaxAllocHeap();
    d["control_ticks"] = g_control_ticks.load(); d["cutoff_ticks"] = g_cutoff_ticks.load(); d["rtc_present"] = g_rtc_present;
    d["ws_clients"] = ws_clients(); d["rssi"] = WiFi.RSSI();
    return reply(r, 200, d);
  }
  return error(r, 404, "not_found", "no such route");
}

static void on_close(httpd_handle_t, int fd) { ws_drop(fd); close(fd); }

// One address may hold 4 of the 7 sockets, so idle connections cannot push the hub's WebSocket off. Not in setup: phones open many.
static esp_err_t on_open(httpd_handle_t h, int fd) {
  int fds[7];
  size_t n = 7;
  if (g_portal || httpd_get_client_list(h, &n, fds) != ESP_OK) return ESP_OK;
  const uint32_t ip = peer_of(fd);
  int same = 0;
  for (size_t i = 0; i < n; i++) same += fds[i] != fd && peer_of(fds[i]) == ip;
  return same < 4 ? ESP_OK : ESP_FAIL;
}

void api_start() {
  token = store_token();
  ws_q = xQueueCreate(48, sizeof(Msg));             // one config apply with 8 relays publishes about 20 at once
  httpd_config_t c = HTTPD_DEFAULT_CONFIG();
  c.max_open_sockets = 7;
  c.backlog_conn = 4;
  c.lru_purge_enable = true;
  c.stack_size = 8192;
  c.core_id = 0;
  c.max_uri_handlers = 12;
  c.send_wait_timeout = 3;
  c.close_fn = on_close;
  c.open_fn = on_open;
  c.uri_match_fn = httpd_uri_match_wildcard;
  ESP_ERROR_CHECK(httpd_start(&server, &c));
  httpd_uri_t ws{};
  ws.uri = "/ws"; ws.method = HTTP_GET; ws.handler = ws_handler; ws.is_websocket = true;
  httpd_register_uri_handler(server, &ws);
  for (httpd_method_t m : {HTTP_GET, HTTP_POST, HTTP_PUT, HTTP_DELETE}) {
    const httpd_uri_t u{"/api/v1/*", m, api, nullptr};
    httpd_register_uri_handler(server, &u);
  }
  portal_register(server);
  xTaskCreatePinnedToCore(ws_task, "ws", 4096, nullptr, 5, nullptr, 0);
}

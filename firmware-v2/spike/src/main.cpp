// S1 spike (docs/architecture-v2/09 §7): esp_http_server + WebSocket under load,
// with a 1 s control task on its own core. Measures control jitter, heap floor, WDT resets.
#include <Arduino.h>
#include <WiFi.h>
#include <esp_http_server.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>
#include <lwip/sockets.h>

#define RELAY_TEST_PIN 26     // toggled every tick: scope/logic analyser = ground-truth jitter
#define MAX_WS 4

static httpd_handle_t server;
static SemaphoreHandle_t mu;
static int ws_fds[MAX_WS];

// ---- control task stats (written by control, read by /state) ----
static volatile uint32_t ticks, jit_max_us;
static volatile uint32_t bucket[5];        // <1ms, <5ms, <20ms, <50ms, >=50ms
static volatile uint32_t ws_rejected;

static void control_task(void*) {
  esp_task_wdt_add(nullptr);               // starve > 5 s => panic reboot (counts as WDT reset)
  pinMode(RELAY_TEST_PIN, OUTPUT);
  int64_t t0 = esp_timer_get_time();
  TickType_t last = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&last, pdMS_TO_TICKS(1000));
    uint32_t j = (uint32_t)llabs(esp_timer_get_time() - (t0 + (int64_t)(++ticks) * 1000000));
    if (j > jit_max_us) jit_max_us = j;
    bucket[j < 1000 ? 0 : j < 5000 ? 1 : j < 20000 ? 2 : j < 50000 ? 3 : 4]++;
    digitalWrite(RELAY_TEST_PIN, ticks & 1);
    esp_task_wdt_reset();
  }
}

// ---- WS client table ----
static bool ws_add(int fd) {
  bool ok = false;
  xSemaphoreTake(mu, portMAX_DELAY);
  for (int i = 0; i < MAX_WS && !ok; i++) if (!ws_fds[i]) { ws_fds[i] = fd; ok = true; }
  xSemaphoreGive(mu);
  return ok;
}
static void ws_del(int fd) {
  xSemaphoreTake(mu, portMAX_DELAY);
  for (int i = 0; i < MAX_WS; i++) if (ws_fds[i] == fd) ws_fds[i] = 0;
  xSemaphoreGive(mu);
}
static int ws_count() { int n = 0; for (int i = 0; i < MAX_WS; i++) n += ws_fds[i] != 0; return n; }

static void on_close(httpd_handle_t, int fd) { ws_del(fd); close(fd); }   // custom close_fn must close()

// ---- handlers ----
static esp_err_t state_get(httpd_req_t* r) {
  char b[400];
  snprintf(b, sizeof b,
    "{\"uptime_s\":%lu,\"ticks\":%lu,\"free_heap\":%u,\"min_free_heap\":%u,\"largest_block\":%u,"
    "\"ws_clients\":%d,\"ws_rejected\":%lu,\"jitter_max_us\":%lu,\"jitter_buckets\":[%lu,%lu,%lu,%lu,%lu],"
    "\"reset_reason\":%d}",
    (unsigned long)(millis() / 1000), (unsigned long)ticks, ESP.getFreeHeap(), ESP.getMinFreeHeap(),
    ESP.getMaxAllocHeap(), ws_count(), (unsigned long)ws_rejected, (unsigned long)jit_max_us,
    (unsigned long)bucket[0], (unsigned long)bucket[1], (unsigned long)bucket[2],
    (unsigned long)bucket[3], (unsigned long)bucket[4], (int)esp_reset_reason());
  httpd_resp_set_type(r, "application/json");
  httpd_resp_set_hdr(r, "Connection", "close");   // short-lived: keep socket slots for WS
  return httpd_resp_send(r, b, HTTPD_RESP_USE_STRLEN);
}

// 500 fake samples, chunked: models hub backfill (/history) with minimal heap.
static esp_err_t history_get(httpd_req_t* r) {
  httpd_resp_set_type(r, "application/json");
  httpd_resp_set_hdr(r, "Connection", "close");
  httpd_resp_send_chunk(r, "{\"samples\":[", HTTPD_RESP_USE_STRLEN);
  char b[64];
  for (int i = 0; i < 500; i++) {
    int n = snprintf(b, sizeof b, "%s{\"t\":%d,\"water_temp\":25.%d,\"tds\":%d}", i ? "," : "", i * 60, i % 10, 180 + i % 7);
    if (httpd_resp_send_chunk(r, b, n) != ESP_OK) return ESP_FAIL;
  }
  httpd_resp_send_chunk(r, "]}", HTTPD_RESP_USE_STRLEN);
  return httpd_resp_send_chunk(r, nullptr, 0);
}

static esp_err_t ws_handler(httpd_req_t* r) {
  int fd = httpd_req_to_sockfd(r);
  if (r->method == HTTP_GET) {                       // handshake
    if (!ws_add(fd)) { ws_rejected++; return ESP_FAIL; }   // 5th client: refused
    return ESP_OK;
  }
  httpd_ws_frame_t f = {};
  f.type = HTTPD_WS_TYPE_TEXT;
  if (httpd_ws_recv_frame(r, &f, 0) != ESP_OK) { ws_del(fd); return ESP_FAIL; }
  uint8_t buf[64];
  if (f.len > sizeof buf) { ws_del(fd); return ESP_FAIL; }
  if (f.len) { f.payload = buf; if (httpd_ws_recv_frame(r, &f, f.len) != ESP_OK) { ws_del(fd); return ESP_FAIL; } }
  if (f.type == HTTPD_WS_TYPE_CLOSE) ws_del(fd);
  return ESP_OK;
}

// ---- WS broadcaster, core 0 ----
static void broadcast_task(void*) {
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(1000));
    char m[96];
    int n = snprintf(m, sizeof m, "{\"type\":\"sample\",\"t\":%lu,\"water_temp\":25.4,\"tds\":182}", (unsigned long)millis());
    httpd_ws_frame_t f = {};
    f.type = HTTPD_WS_TYPE_TEXT; f.payload = (uint8_t*)m; f.len = n;
    int fds[MAX_WS];
    xSemaphoreTake(mu, portMAX_DELAY); memcpy(fds, ws_fds, sizeof fds); xSemaphoreGive(mu);
    for (int i = 0; i < MAX_WS; i++)
      if (fds[i] && httpd_ws_send_frame_async(server, fds[i], &f) != ESP_OK) ws_del(fds[i]);
  }
}

void setup() {
  Serial.begin(115200);
  mu = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(control_task, "control", 4096, nullptr, 20, nullptr, 1);   // started before WiFi

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(250);
  Serial.printf("up: http://%s/state\n", WiFi.localIP().toString().c_str());

  httpd_config_t c = HTTPD_DEFAULT_CONFIG();
  c.max_open_sockets = 7;           // lwIP default 10 sockets - 3 used by httpd internally
  c.backlog_conn = 4;
  c.lru_purge_enable = true;
  c.stack_size = 6144;
  c.core_id = 0;
  c.close_fn = on_close;
  ESP_ERROR_CHECK(httpd_start(&server, &c));

  httpd_uri_t s = { "/state", HTTP_GET, state_get, nullptr };
  httpd_uri_t h = { "/history", HTTP_GET, history_get, nullptr };
  httpd_uri_t w = { "/ws", HTTP_GET, ws_handler, nullptr, true };   // is_websocket (needs CONFIG_HTTPD_WS_SUPPORT)
  httpd_register_uri_handler(server, &s);
  httpd_register_uri_handler(server, &h);
  httpd_register_uri_handler(server, &w);
  xTaskCreatePinnedToCore(broadcast_task, "bcast", 3072, nullptr, 5, nullptr, 0);
}

void loop() { delay(60000); }

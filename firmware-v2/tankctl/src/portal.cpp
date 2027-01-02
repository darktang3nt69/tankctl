// Setup from a phone: WPA2 SoftAP + captive DNS + one form (04 §11). Served only to clients of the SoftAP.
#include "app.h"
#include <DNSServer.h>
#include <WiFi.h>
#include <esp_mac.h>
#include <esp_http_server.h>
#include <lwip/sockets.h>
#include "logic/util.h"

static DNSServer dns;
static String scan_options;
static String form_key;                                 // in the form and back again: another web page cannot post it

void portal_start() {
  const NetCfg net = store_net();
  WiFi.mode(net.ssid.length() ? WIFI_AP_STA : WIFI_AP);
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char name[16];
  snprintf(name, sizeof name, "TankCtl-%02X%02X", mac[4], mac[5]);
  const String pin = store_ap_pin();
  WiFi.softAP(name, pin.c_str());
  dns.start(53, "*", WiFi.softAPIP());
  form_key = String(esp_random(), HEX) + String(esp_random(), HEX);
  WiFi.scanNetworks(true);
  Serial.printf("Setup: join WiFi '%s' (password %s), then open http://192.168.4.1/\n", name, pin.c_str());
}
void portal_stop() {
  dns.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
}
void portal_poll() {
  dns.processNextRequest();
  const int n = WiFi.scanComplete();
  if (n < 0) return;
  String o;
  for (int i = 0; i < n && i < 20; i++) {
    const std::string s = tc::html_escape(WiFi.SSID(i).c_str());
    if (!s.empty()) o += "<option value=\"" + String(s.c_str()) + "\">";
  }
  scan_options = o;
  WiFi.scanDelete();
}

static bool from_ap(httpd_req_t* r) {                  // the LAN must never be able to post new WiFi settings
  if (!g_portal) return false;
  sockaddr_in6 a{};
  socklen_t len = sizeof a;
  if (getsockname(httpd_req_to_sockfd(r), (sockaddr*)&a, &len)) return false;
  const uint32_t ip = a.sin6_family == AF_INET ? ((sockaddr_in*)&a)->sin_addr.s_addr : a.sin6_addr.un.u32_addr[3];
  if (ip != (uint32_t)WiFi.softAPIP()) return false;
  len = sizeof a;                                      // and the caller must be on the hotspot, not routed in from the LAN
  if (getpeername(httpd_req_to_sockfd(r), (sockaddr*)&a, &len)) return false;
  const uint32_t from = a.sin6_family == AF_INET ? ((sockaddr_in*)&a)->sin_addr.s_addr : a.sin6_addr.un.u32_addr[3];
  return (from & 0x00FFFFFF) == (ip & 0x00FFFFFF);     // same /24 (network byte order)
}

// Captive DNS answers for every name: only our own address counts, or a web page could read the form key under its own name.
static bool own_host(httpd_req_t* r) {
  char h[24];
  return httpd_req_get_hdr_value_str(r, "Host", h, sizeof h) == ESP_OK && !strcmp(h, "192.168.4.1");
}
static esp_err_t closing(httpd_req_t* r, esp_err_t e) { return r->content_len ? ESP_FAIL : e; }   // an unread body is not drained

static esp_err_t page(httpd_req_t* r, const char* message) {
  const NetCfg net = store_net();
  auto esc = [](const String& s) { return tc::html_escape(s.c_str()); };
  std::string h =
      "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>TankCtl setup</title>"
      "<style>body{font:16px system-ui;max-width:28em;margin:2em auto;padding:0 1em}label{display:block;margin-top:1em}"
      "input,textarea,button{width:100%;box-sizing:border-box;font:inherit;padding:.5em}button{margin-top:1.5em}</style><h1>TankCtl setup</h1>";
  h += std::string("<p><strong>") + message + "</strong></p><form method=post action=/save>";
  h += std::string("<input type=hidden name=key value=") + form_key.c_str() + ">";
  h += "<label>WiFi name<input name=ssid list=nets maxlength=32 required value=\"" + esc(net.ssid) + "\"></label><datalist id=nets>" + scan_options.c_str() + "</datalist>";
  h += "<label>WiFi password<input name=pass type=password maxlength=63></label>";
  h += "<label>Hub address<input name=hub type=url pattern='https://.+' maxlength=128 required placeholder=https://hub.example.com value=\"" + esc(net.hub) + "\"></label>";
  h += "<label>Tank id<input name=id pattern='[a-z0-9][a-z0-9-]{0,31}' value=\"" + esc(g_device_id) + "\"></label>";
  h += "<label>Hub CA certificate (PEM), only if the hub uses its own certificate<textarea name=ca rows=5 maxlength=2400>" + esc(net.ca) + "</textarea></label>";
  h += "<button>Save and restart</button></form><p><a href=/>Rescan</a></p>";
  httpd_resp_set_type(r, "text/html; charset=utf-8");
  httpd_resp_set_hdr(r, "Connection", "close");
  httpd_resp_set_hdr(r, "Cache-Control", "no-store");
  return httpd_resp_send(r, h.data(), h.size());
}

static esp_err_t get_page(httpd_req_t* r) {
  if (!from_ap(r)) return closing(r, httpd_resp_send_404(r));
  if (strcmp(r->uri, "/") || !own_host(r)) {                           // captive-portal probes: send the phone to the form
    httpd_resp_set_status(r, "302 Found");
    httpd_resp_set_hdr(r, "Location", "http://192.168.4.1/");
    return closing(r, httpd_resp_send(r, nullptr, 0));
  }
  WiFi.scanNetworks(true);
  return closing(r, page(r, "Choose your WiFi and enter the hub address."));
}

static esp_err_t save(httpd_req_t* r) {
  if (!from_ap(r) || !own_host(r)) return closing(r, httpd_resp_send_404(r));
  if (r->content_len > 8192) return closing(r, httpd_resp_send_err(r, HTTPD_400_BAD_REQUEST, "too large"));
  std::string body(r->content_len, 0);
  for (size_t got = 0; got < body.size();) {
    const int n = httpd_req_recv(r, &body[got], body.size() - got);
    if (n <= 0) return ESP_FAIL;
    got += n;
  }
  const NetCfg old = store_net();
  auto v = [&](const char* k) { return String(tc::form_value(body, k).c_str()); };
  if (v("key") != form_key) return page(r, "This page is out of date. Check the details and save again.");
  NetCfg n{v("ssid"), v("pass"), v("hub"), v("ca"), v("id")};
  n.hub.trim();
  while (n.hub.endsWith("/")) n.hub.remove(n.hub.length() - 1);
  n.ca.replace("\r", "");
  n.ca.trim();
  if (n.ca.length()) n.ca += "\n";
  if (!n.pass.length() && n.ssid == old.ssid) n.pass = old.pass;
  bool id_ok = n.id.length() <= 32 && n.id.length() > 0 && n.id[0] != '-';
  for (char c : n.id) id_ok &= (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-';
  if (!n.ssid.length() || n.ssid.length() > 32) return page(r, "Enter the WiFi name.");
  if (n.pass.length() && n.pass.length() < 8) return page(r, "A WiFi password has at least 8 characters.");
  if (!n.hub.startsWith("https://") || n.hub.length() < 11 || n.hub.length() > 128) return page(r, "The hub address must start with https://");
  if (!id_ok) return page(r, "The tank id may only use a-z, 0-9 and -.");
  if (n.ca.length() && !n.ca.startsWith("-----BEGIN CERTIFICATE-----")) return page(r, "That is not a PEM certificate.");
  if (n.hub != old.hub || n.id != old.id) store_set_accepted(false);
  if (!store_net_save(n)) return page(r, "Could not save.");
  if (old.hub.length() && n.hub != old.hub) store_drop_token();   // the old hub must not keep control of the tank
  page(r, "Saved. Restarting. Accept the tank in the web app when it appears.");
  delay(800);
  esp_restart();
  return ESP_OK;
}

void portal_register(void* server) {
  const httpd_uri_t s{"/save", HTTP_POST, save, nullptr};
  const httpd_uri_t g{"/*", HTTP_GET, get_page, nullptr};
  httpd_register_uri_handler((httpd_handle_t)server, &s);
  httpd_register_uri_handler((httpd_handle_t)server, &g);
}

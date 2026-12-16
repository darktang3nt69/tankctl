// NVS. Config uses A/B slots with a CRC; "active" is the commit point (03 §9). The pin table is kept apart.
#include "app.h"
#include <Preferences.h>
#include <esp_random.h>
#include <esp_rom_crc.h>
#include <mbedtls/sha256.h>
#include "logic/canon.h"

static String get(const char* ns, const char* key) {
  Preferences p;
  if (!p.begin(ns, true)) return "";
  return p.isKey(key) ? p.getString(key) : String();
}
static bool put(const char* ns, const char* key, const String& v) {
  Preferences p;
  return p.begin(ns) && (p.putString(key, v) == v.length());
}

NetCfg store_net() { return {get("net", "ssid"), get("net", "pass"), get("net", "hub"), get("net", "ca"), get("net", "id")}; }
bool store_net_save(const NetCfg& n) {
  return put("net", "ssid", n.ssid) && put("net", "pass", n.pass) && put("net", "hub", n.hub) && put("net", "ca", n.ca) && put("net", "id", n.id);
}

String store_token() {
  String t = get("auth", "token");
  if (t.length()) return t;
  static const char a[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (int i = 0; i < 43; i++) t += a[esp_random() & 63];
  put("auth", "token", t);
  return t;
}
void store_drop_token() {
  Preferences p;
  if (p.begin("auth")) p.remove("token");
}
String store_ap_pin() {
  String pin = get("sys", "pin");
  if (pin.length() == 8) return pin;
  static const char a[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  pin = "";
  for (int i = 0; i < 8; i++) pin += a[esp_random() & 31];
  put("sys", "pin", pin);
  return pin;
}
bool store_accepted() {
  Preferences p;
  return p.begin("auth", true) && p.isKey("accepted") && p.getBool("accepted");
}
void store_set_accepted(bool v) {
  if (v == store_accepted()) return;
  Preferences p;
  if (p.begin("auth")) p.putBool("accepted", v);
}
uint32_t store_count_boot() {
  Preferences p;
  if (!p.begin("sys")) return 0;
  const uint32_t n = p.getUInt("boots", 0) + 1;
  p.putUInt("boots", n);
  return n;
}

std::string config_hash(const std::string& json) {
  const std::string c = tc::canonical(json.data(), json.size(), "rev");
  uint8_t d[32];
  mbedtls_sha256((const uint8_t*)c.data(), c.size(), d, 0);
  char hex[17];
  for (int i = 0; i < 8; i++) snprintf(hex + 2 * i, 3, "%02x", d[i]);
  return hex;
}

struct Meta { uint32_t rev, crc, len; };
static uint32_t crc(const std::string& s) { return esp_rom_crc32_le(0, (const uint8_t*)s.data(), s.size()); }

bool store_load_pins(tc::PinTable& t) {
  Preferences p;
  if (!p.begin("cfg", true) || !p.isKey("pins")) return false;
  return p.getBytes("pins", &t, sizeof t) == sizeof t && t.n <= 8;
}

bool store_load_config(tc::DeviceCfg& out, std::string& json, std::string& hash) {
  Preferences p;
  if (!p.begin("cfg", true) || !p.isKey("active")) return false;
  const bool b = p.getUChar("active") == 'b';
  for (const char* slot : {b ? "b" : "a", b ? "a" : "b"}) {       // active first, then the older one
    const std::string mk = std::string(slot) + "_meta";
    Meta m{};
    if (!p.isKey(slot) || p.getBytes(mk.c_str(), &m, sizeof m) != sizeof m || m.len > 6144) continue;
    std::string s(m.len, 0);
    if (p.getBytes(slot, &s[0], m.len) != m.len || crc(s) != m.crc) continue;
    tc::Errors err;
    if (!tc::parse_config(s.data(), s.size(), out, err)) continue;
    json = s;
    hash = config_hash(s);
    return true;
  }
  return false;
}

bool store_save_config(const tc::DeviceCfg& c, const std::string& json) {
  Preferences p;
  if (!p.begin("cfg")) return false;
  const uint8_t active = p.isKey("active") ? p.getUChar("active") : 'b';
  const char* slot = active == 'a' ? "b" : "a";
  const std::string mk = std::string(slot) + "_meta";
  const Meta m{c.rev, crc(json), (uint32_t)json.size()};
  tc::PinTable old{};
  const bool had = p.isKey("pins") && p.getBytes("pins", &old, sizeof old) == sizeof old;
  // Each put is an nvs_commit: when this returns true the config survives power loss.
  if (p.putBytes(slot, json.data(), json.size()) != json.size()) return false;
  if (p.putBytes(mk.c_str(), &m, sizeof m) != sizeof m) return false;
  if (p.putBytes("pins", &c.pins, sizeof c.pins) != sizeof c.pins) return false;
  if (p.putUChar("active", slot[0]) != 1) { if (had) p.putBytes("pins", &old, sizeof old); return false; }
  return true;
}

void store_factory_reset() {
  for (const char* ns : {"net", "auth", "cfg"}) { Preferences p; if (p.begin(ns)) p.clear(); }
}

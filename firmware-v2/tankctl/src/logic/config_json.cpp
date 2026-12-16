#include "config_json.h"
#include <ArduinoJson.h>
#include <stdio.h>
#include <string.h>

namespace tc {
using tankctl::Kind;
using tankctl::SensorKind;

namespace {

struct V {
  Errors& err; bool ok = true;
  void fail(const char* code, const char* fmt, int a = 0, int b = 0) {
    ok = false;
    if (err.n >= 8) return;
    FieldError& f = err.e[err.n++];
    snprintf(f.pointer, sizeof f.pointer, fmt, a, b);
    snprintf(f.code, sizeof f.code, "%s", code);
  }
};

// No member outside the space-separated `allowed` list.
bool only(JsonObjectConst o, const char* allowed) {
  for (JsonPairConst kv : o) {
    const char* k = kv.key().c_str();
    const size_t n = strlen(k);
    const char* at = allowed;
    bool found = false;
    while ((at = strstr(at, k))) {
      if (n && (at == allowed || at[-1] == ' ') && (at[n] == ' ' || !at[n])) { found = true; break; }
      at++;
    }
    if (!found) return false;
  }
  return true;
}
int index_of(const char* v, const char* const* list, int n) {
  if (v) for (int i = 0; i < n; i++) if (!strcmp(v, list[i])) return i;
  return -1;
}
bool ident(const char* s, bool device) {      // ^[a-z][a-z0-9_]{0,15}$ ; device ids: ^[a-z0-9][a-z0-9-]{0,31}$
  if (!s || !*s || strlen(s) > (device ? 32u : 16u)) return false;
  for (const char* c = s; *c; c++) {
    const bool lower = *c >= 'a' && *c <= 'z', digit = *c >= '0' && *c <= '9';
    if (c == s ? !(lower || (device && digit)) : !(lower || digit || *c == (device ? '-' : '_'))) return false;
  }
  return true;
}
bool posix_tz(const char* s) {                // std name (>=3 letters or <...>) followed by an offset
  if (!s || strlen(s) > 64) return false;
  const char* c = s;
  if (*c == '<') { c = strchr(c, '>'); if (!c) return false; c++; }
  else { while ((*c | 32) >= 'a' && (*c | 32) <= 'z') c++; if (c - s < 3) return false; }
  if (*c == '+' || *c == '-') c++;
  return *c >= '0' && *c <= '9';
}
int hhmm(const char* s) {
  if (!s || strlen(s) != 5 || s[2] != ':') return -1;
  for (int i : {0, 1, 3, 4}) if (s[i] < '0' || s[i] > '9') return -1;
  const int h = (s[0] - '0') * 10 + s[1] - '0', m = (s[3] - '0') * 10 + s[4] - '0';
  return h < 24 && m < 60 ? h * 60 + m : -1;
}
bool in_range(JsonVariantConst v, double lo, double hi) { return v.is<double>() && v.as<double>() >= lo && v.as<double>() <= hi; }
bool int_in(JsonVariantConst v, long lo, long hi) { return v.is<long>() && v.as<long>() >= lo && v.as<long>() <= hi; }

const char* const KINDS[] = {"light", "pump", "co2", "heater", "generic"};
const char* const ONOFF[] = {"off", "on"};
const char* const LEVELS[] = {"LOW", "HIGH"};
const char* const CONTACTS[] = {"NO", "NC"};
const char* const MODES[] = {"auto", "manual"};
const uint8_t OUTPUT_PINS[] = {2, 4, 5, 12, 13, 14, 16, 17, 18, 19, 25, 26, 27, 32, 33};

bool output_pin(JsonVariantConst gpio);

void relay(V& v, JsonObjectConst r, int i, DeviceCfg& out) {
  tankctl::RelaySpec& s = out.core.relays[i];
  Pin& p = out.pins.p[i];
  if (!only(r, "name kind gpio coil_active contact default_state fail_safe ceiling_s min_on_s min_off_s mode manual_state schedule control"))
    v.fail("additionalProperties", "/relays/%d", i);
  const char* name = r["name"];
  if (ident(name, false)) { strcpy(s.name, name); strcpy(p.name, name); } else v.fail("pattern", "/relays/%d/name", i);
  const int kind = index_of(r["kind"], KINDS, 5), level = index_of(r["coil_active"], LEVELS, 2), contact = index_of(r["contact"], CONTACTS, 2);
  const int def = index_of(r["default_state"], ONOFF, 2), safe = index_of(r["fail_safe"], ONOFF, 2), mode = index_of(r["mode"], MODES, 2);
  if (kind < 0) v.fail("enum", "/relays/%d/kind", i);
  if (level < 0) v.fail("enum", "/relays/%d/coil_active", i);
  if (contact < 0) v.fail("enum", "/relays/%d/contact", i);
  if (def < 0) v.fail("enum", "/relays/%d/default_state", i);
  if (safe < 0) v.fail(r["fail_safe"].isNull() ? "required" : "enum", "/relays/%d/fail_safe", i);
  if (mode < 0) v.fail("enum", "/relays/%d/mode", i);

  if (!output_pin(r["gpio"])) v.fail("pin_not_allowed", "/relays/%d/gpio", i);

  s.kind = (Kind)(kind < 0 ? 4 : kind);
  s.gpio = r["gpio"] | 0;
  s.default_on = def == 1; s.fail_safe_on = safe == 1; s.manual = mode == 1;
  JsonVariantConst ms = r["manual_state"];
  const int manual_state = index_of(ms, ONOFF, 2);
  if ((!ms.isNull() && manual_state < 0) || (mode == 1 && manual_state < 0)) v.fail("enum", "/relays/%d/manual_state", i);
  s.manual_on = manual_state == 1;

  if (!r["ceiling_s"].is<JsonVariantConst>()) v.fail("required", "/relays/%d/ceiling_s", i);
  else if (!r["ceiling_s"].isNull()) {
    if (!int_in(r["ceiling_s"], 60, 86400)) v.fail("range", "/relays/%d/ceiling_s", i);
    s.ceiling_s = r["ceiling_s"] | 0;
  }
  for (const char* key : {"min_on_s", "min_off_s"})
    if (!r[key].isUnbound() && !int_in(r[key], 0, 3600)) v.fail("range", "/relays/%d", i);
  out.min_on_s[i] = r["min_on_s"] | 0;                       // enforced at the output stage (util.h next_output)
  out.min_off_s[i] = r["min_off_s"] | 0;
  if (!r["control"].isNull()) v.fail("type", "/relays/%d/control", i);

  if (!r["schedule"].is<JsonVariantConst>()) v.fail("required", "/relays/%d/schedule", i);
  else if (!r["schedule"].isNull()) {
    JsonObjectConst sc = r["schedule"];
    JsonArrayConst w = sc["windows"];
    if (!only(sc, "windows") || w.size() < 1 || w.size() > 4) v.fail("type", "/relays/%d/schedule", i);
    else {
      s.has_schedule = true;
      for (JsonObjectConst e : w) {
        const int n = s.sched.n++, on = hhmm(e["on"]), off = hhmm(e["off"]);
        if (!only(e, "on off days") || on < 0 || off < 0 || !int_in(e["days"], 1, 127)) v.fail("pattern", "/relays/%d/schedule/windows/%d", i, n);
        s.sched.w[n] = {(uint16_t)(on < 0 ? 0 : on), (uint16_t)(off < 0 ? 0 : off), (uint8_t)(e["days"] | 0)};
      }
    }
  }
  p.gpio = s.gpio; p.active_high = level == 1; p.nc = contact == 1; p.fail_safe_on = s.fail_safe_on;
  p.kind = (uint8_t)s.kind;
  const uint32_t limit = tankctl::relay_ceiling_s(s); p.ceiling_s = limit ? limit : tankctl::kNoCeiling;
}

void sensor(V& v, JsonObjectConst o, int i, DeviceCfg& out) {
  tankctl::SensorSpec& s = out.core.sensors[i];
  if (!only(o, "id kind gpio offset_c k temp_from")) v.fail("additionalProperties", "/sensors/%d", i);
  const char* id = o["id"];
  if (ident(id, false)) strcpy(s.id, id); else v.fail("pattern", "/sensors/%d/id", i);
  const char* const kinds[] = {"ds18b20", "tds_adc"};
  const int kind = index_of(o["kind"], kinds, 2);
  if (kind < 0) { v.fail("enum", "/sensors/%d/kind", i); return; }
  s.kind = (SensorKind)kind;
  const int gpio = o["gpio"] | -1;
  s.gpio = gpio < 0 ? 0 : gpio;
  out.k[i] = 0.5f;
  if (kind == 0) {
    if (gpio != 23) v.fail("const", "/sensors/%d/gpio", i);
    if (!o["k"].isUnbound() || !o["temp_from"].isUnbound()) v.fail("not", "/sensors/%d", i);
    if (!o["offset_c"].isUnbound() && !in_range(o["offset_c"], -5, 5)) v.fail("range", "/sensors/%d/offset_c", i);
    out.offset_c[i] = o["offset_c"] | 0.0f;
  } else {
    if (!(gpio == 32 || gpio == 33 || gpio == 34 || gpio == 35 || gpio == 36 || gpio == 39)) v.fail("enum", "/sensors/%d/gpio", i);
    if (!o["offset_c"].isUnbound()) v.fail("not", "/sensors/%d", i);
    if (!o["k"].isUnbound() && !in_range(o["k"], 0.1, 2.0)) v.fail("range", "/sensors/%d/k", i);
    out.k[i] = o["k"] | 0.5f;
    if (!o["temp_from"].isUnbound()) {
      const char* from = o["temp_from"];
      if (ident(from, false)) strcpy(s.temp_from, from); else v.fail("pattern", "/sensors/%d/temp_from", i);
    }
  }
}

void feeder(V& v, JsonVariantConst f, DeviceCfg& out) {
  JsonObjectConst o = f;
  if (o.isNull() || !only(o, "gpio start angle portions")) { v.fail("type", "/feeder"); return; }
  if (!output_pin(o["gpio"])) v.fail("pin_not_allowed", "/feeder/gpio");
  if (!int_in(o["angle"], 1, 180)) v.fail("range", "/feeder/angle");
  if (!int_in(o["portions"], 1, 5)) v.fail("range", "/feeder/portions");
  if (!o["start"].isUnbound() && (!int_in(o["start"], 0, 179) || (o["start"] | 0) + (o["angle"] | 0) > 180)) v.fail("range", "/feeder/start");
  out.feeder = {(uint8_t)(o["gpio"] | 0), (uint8_t)(o["angle"] | 0), (uint8_t)(o["portions"] | 0), (uint8_t)(o["start"] | 0)};
  bool clash = false;
  for (int i = 0; i < out.core.n_relays; i++) clash |= out.core.relays[i].gpio == out.feeder.gpio;
  for (int i = 0; i < out.core.n_sensors; i++) clash |= out.core.sensors[i].gpio == out.feeder.gpio;
  if (clash) v.fail("dup_gpio", "/feeder/gpio");
}

bool output_pin(JsonVariantConst gpio) { return gpio.is<int>() && is_output_pin(gpio.as<int>()); }

}  // namespace

bool is_output_pin(int gpio) {
  for (uint8_t allowed : OUTPUT_PINS) if (gpio == allowed) return true;
  return false;
}

bool pin_in_use(const DeviceCfg& c, int gpio, bool for_feeder) {
  for (int i = 0; i < c.core.n_relays; i++) if (c.core.relays[i].gpio == gpio) return true;
  for (int i = 0; i < c.core.n_sensors; i++) if (c.core.sensors[i].gpio == gpio) return true;
  return !for_feeder && c.feeder.gpio && c.feeder.gpio == gpio;
}

bool parse_config(const char* json, size_t len, DeviceCfg& out, Errors& err) {
  out = DeviceCfg{};
  err.n = 0;
  V v{err};
  JsonDocument doc;
  if (deserializeJson(doc, json, len) || !doc.is<JsonObjectConst>()) { v.fail("bad_json", "/"); return false; }
  JsonObjectConst root = doc.as<JsonObjectConst>();
  if (!only(root, "schema rev device relays sensors feeder limits ack")) v.fail("additionalProperties", "/");
  if (!int_in(root["schema"], 1, 1)) v.fail("const", "/schema");
  if (!int_in(root["rev"], 1, 2000000000L)) v.fail("minimum", "/rev"); else out.rev = root["rev"];

  JsonObjectConst dev = root["device"];
  const char* id = dev["id"];
  const char* tz = dev["tz"];
  if (!only(dev, "id tz metrics_open")) v.fail("additionalProperties", "/device");
  if (ident(id, true)) strcpy(out.id, id); else v.fail("pattern", "/device/id");
  if (posix_tz(tz)) strcpy(out.tz, tz); else v.fail("tz", "/device/tz");

  JsonArrayConst relays = root["relays"];
  if (relays.size() < 1 || relays.size() > 8) v.fail("maxItems", "/relays");
  else for (JsonObjectConst r : relays) { relay(v, r, out.core.n_relays, out); out.core.n_relays++; }
  out.pins.n = out.core.n_relays;

  if (!root["sensors"].is<JsonArrayConst>() || root["sensors"].size() > 4) v.fail("maxItems", "/sensors");
  else for (JsonObjectConst s : root["sensors"].as<JsonArrayConst>()) { sensor(v, s, out.core.n_sensors, out); out.core.n_sensors++; }

  if (!root["feeder"].isUnbound()) feeder(v, root["feeder"], out);

  JsonObjectConst lim = root["limits"], ack = root["ack"];
  if (!only(lim, "temp_valid_min_c temp_valid_max_c") ||
      (!lim["temp_valid_min_c"].isUnbound() && !in_range(lim["temp_valid_min_c"], -5, 20)) ||
      (!lim["temp_valid_max_c"].isUnbound() && !in_range(lim["temp_valid_max_c"], 25, 60))) v.fail("range", "/limits");
  out.temp_min_c = lim["temp_valid_min_c"] | 1.0f;
  out.temp_max_c = lim["temp_valid_max_c"] | 45.0f;
  if (!only(ack, "heater_backstop generic_unbounded")) v.fail("additionalProperties", "/ack");
  out.core.ack_generic_unbounded = ack["generic_unbounded"] | false;
  if (!v.ok) return false;

  tankctl::CfgErr sem[8];                                   // cross-field rules live in the core
  const int n = tankctl::validate(out.core, sem, 8);
  for (int i = 0; i < n; i++) {
    const int r = sem[i].relay, s = sem[i].sensor, w = sem[i].window;
    switch (sem[i].code) {
      case tankctl::Err::DupRelayName: v.fail("dup_relay_name", "/relays/%d/name", r); break;
      case tankctl::Err::DupGpio: if (r >= 0) v.fail("dup_gpio", "/relays/%d/gpio", r); else v.fail("dup_gpio", "/sensors/%d/gpio", s); break;
      case tankctl::Err::WindowEqual: v.fail("window_equal", "/relays/%d/schedule/windows/%d", r, w); break;
      case tankctl::Err::CeilingRequired: v.fail("ceiling_required", "/relays/%d/ceiling_s", r); break;
      case tankctl::Err::CeilingExceedsHard: v.fail("ceiling_exceeds_hard", "/relays/%d/ceiling_s", r); break;
      case tankctl::Err::DupSensorId: v.fail("dup_sensor_id", "/sensors/%d/id", s); break;
      case tankctl::Err::TempFromMissing: v.fail("temp_from_missing", "/sensors/%d/temp_from", s); break;
    }
  }
  return v.ok;
}

}

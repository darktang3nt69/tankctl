// Relay output, the control tick (core), the independent cutoff watchdog, sensors, RTC and the two rings.
#include "app.h"
#include "logic/util.h"
#include <DallasTemperature.h>
#include <OneWire.h>
#include <WiFi.h>
#include <Wire.h>
#include <driver/gpio.h>
#include <driver/rtc_io.h>
#include <esp_sntp.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <sys/time.h>
#include <algorithm>

using namespace tankctl;

tankctl::Core g_core;
tc::DeviceCfg g_cfg{};
std::string g_cfg_json, g_cfg_hash;
uint32_t g_boot_id, g_boot_count;
bool g_rtc_present;
std::atomic<uint32_t> g_control_ticks, g_cutoff_ticks;
SensorValue g_temp, g_tds;

static SemaphoreHandle_t mu = xSemaphoreCreateRecursiveMutex();
Lock::Lock() { xSemaphoreTakeRecursive(mu, portMAX_DELAY); }
Lock::~Lock() { xSemaphoreGiveRecursive(mu); }

std::string iso_utc(time_t t) {
  struct tm tm; char b[24];
  gmtime_r(&t, &tm);
  strftime(b, sizeof b, "%Y-%m-%dT%H:%M:%SZ", &tm);
  return b;
}

// ---------------------------------------------------------------- pins
static tc::PinTable pin_slots[2];
static std::atomic<const tc::PinTable*> live_pins{&pin_slots[0]};   // never edited in place: cutoff reads it lock-free
static std::atomic<uint32_t> cut_latch{0};                          // bit per relay, set by the cutoff task
static std::atomic<uint32_t> cut_restart{0};                        // bit per relay: re-armed, count its on-time afresh

static void write_pin(const tc::Pin& p, bool on) { gpio_set_level((gpio_num_t)p.gpio, tc::pin_level(on, p)); }
static void make_output(const tc::Pin& p, bool on) {
  const gpio_num_t g = (gpio_num_t)p.gpio;
  if (rtc_gpio_is_valid_gpio(g)) rtc_gpio_deinit(g);                // a former analog pin
  write_pin(p, on);                                                  // level first, so enabling the output cannot glitch
  gpio_set_direction(g, GPIO_MODE_INPUT_OUTPUT);                     // INPUT_OUTPUT: the cutoff task reads it back
  write_pin(p, on);
}
static void publish_pins(const tc::PinTable& t) {
  tc::PinTable* spare = live_pins.load() == &pin_slots[0] ? &pin_slots[1] : &pin_slots[0];
  *spare = t;
  live_pins.store(spare);
}

void boot_pins(const tc::PinTable& t) {
  for (int i = 0; i < t.n; i++) make_output(t.p[i], t.p[i].fail_safe_on);
  publish_pins(t);
}

// Releases unused pins before new ones are driven, so two outputs never drive the same load (03 §7).
static void change_pins(const tc::PinTable& now) {
  const tc::PinTable old = *live_pins.load();
  bool release[8], redrive[8];
  tc::plan_pins(old, now, release, redrive);
  for (int i = 0; i < old.n; i++) if (release[i]) {
    write_pin(old.p[i], old.p[i].fail_safe_on);
    gpio_set_direction((gpio_num_t)old.p[i].gpio, GPIO_MODE_INPUT);
    gpio_set_pull_mode((gpio_num_t)old.p[i].gpio, GPIO_FLOATING);
  }
  for (int i = 0; i < now.n; i++) if (redrive[i]) make_output(now.p[i], now.p[i].fail_safe_on);
  uint32_t keep = 0;                                   // a config push is not a re-arm: latches follow their relay
  for (int i = 0; i < old.n && i < now.n; i++)
    if (!strcmp(old.p[i].name, now.p[i].name)) keep |= 1u << i;
  cut_latch &= keep;
  publish_pins(now);   // the cutoff task keeps its on-timers for every GPIO that stays in place
}

// ---------------------------------------------------------------- independent cutoff (03 §8)
static void cutoff_task(void*) {
  esp_task_wdt_add(nullptr);
  struct { uint8_t gpio; bool counting, off_pending; uint64_t on_since, off_since; } run[8] = {};
  for (;;) {
    const tc::PinTable* t = live_pins.load();
    const uint64_t now = mono_ms();
    for (int i = 0; i < 8; i++) {
      auto& r = run[i];
      if (i >= t->n) { r.counting = false; continue; }
      const tc::Pin& p = t->p[i];
      if (r.gpio != p.gpio) r = {p.gpio, false, false, 0, 0};
      const uint32_t limit = effective_ceiling_s((Kind)p.kind, p.ceiling_s);
      const bool on = tc::pin_logical(gpio_get_level((gpio_num_t)p.gpio), p);
      if (cut_restart.fetch_and(~(1u << i)) & (1u << i)) r.counting = r.off_pending = false;
      if (cut_latch & (1u << i)) { if (on) write_pin(p, false); r.counting = false; continue; }
      if (on) {
        r.off_pending = false;
        if (!r.counting) { r.counting = true; r.on_since = now; }
        if (limit && now - r.on_since >= (uint64_t)limit * 1000 + 2000) {   // +2 s: the core trips first, this is the backstop
          cut_latch |= 1u << i;
          write_pin(p, false);
        }
      } else if (r.counting) {                                        // counter resets only after 5 s off
        if (!r.off_pending) { r.off_pending = true; r.off_since = now; }
        else if (now - r.off_since >= 5000) r.counting = false;
      }
    }
    g_cutoff_ticks++;
    esp_task_wdt_reset();
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}
void cutoff_start() { xTaskCreatePinnedToCore(cutoff_task, "cutoff", 3072, nullptr, 21, nullptr, 1); }

// ---------------------------------------------------------------- events ring
struct Ev { uint32_t seq; int64_t t; uint64_t at_ms; const char* type; char data[120]; };
static Ev ring[64];
static uint32_t next_seq = 1;

void emit_event(const char* type, JsonDocument& data) {
  Lock l;
  Ev& e = ring[next_seq % 64];
  e.seq = next_seq++;
  e.t = time(nullptr);
  e.at_ms = mono_ms();
  e.type = type;
  if (serializeJson(data, e.data, sizeof e.data) >= sizeof e.data - 1) strcpy(e.data, "{}");
  JsonDocument m;
  m["seq"] = e.seq; m["t"] = iso_utc(e.t); m["type"] = type; m["data"] = serialized((const char*)e.data);
  std::string s;
  serializeJson(m, s);
  ws_publish("event", s, false);
}

std::string events_json(uint32_t boot_id, uint32_t since_seq, int max) {
  Lock l;
  JsonDocument d;
  d["boot_id"] = g_boot_id;
  d["next_seq"] = next_seq;
  if (boot_id != g_boot_id) { d["reset"] = true; since_seq = 0; }
  JsonArray out = d["events"].to<JsonArray>();
  uint32_t first = next_seq > 64 ? next_seq - 64 : 1;
  if (since_seq + 1 > first) first = since_seq + 1;
  for (uint32_t s = first; s < next_seq && (int)out.size() < max; s++) {
    const Ev& e = ring[s % 64];
    JsonObject o = out.add<JsonObject>();
    o["seq"] = e.seq; o["t"] = iso_utc(tc::event_time(e.t, time(nullptr), mono_ms() - e.at_ms, TANKCTL_BUILD_UTC)); o["type"] = e.type; o["data"] = serialized((const char*)e.data);
  }
  std::string s;
  serializeJson(d, s);
  return s;
}

// ---------------------------------------------------------------- history ring (1 per minute, 24 h)
struct Sample { uint32_t t; int16_t temp_c100; uint16_t tds; uint8_t flags; };
static Sample hist[1440];
static uint32_t hist_n;

std::string history_json(int64_t since, int64_t until, int max) {
  std::string s;
  Lock l;
  const uint32_t first = hist_n > 1440 ? hist_n - 1440 : 0;
  uint32_t from = first;
  while (from < hist_n && (int64_t)hist[from % 1440].t < since) from++;
  s = "{\"boot_id\":" + std::to_string(g_boot_id) + ",\"period_s\":60,\"samples\":[";
  int n = 0;
  for (uint32_t i = from; i < hist_n && n < max; i++) {
    const Sample& x = hist[i % 1440];
    if ((int64_t)x.t > until) break;
    if (n++) s += ',';
    s += tc::history_line(iso_utc(x.t).c_str(), x.temp_c100, x.tds, x.flags);
  }
  return s + "]}";
}

// ---------------------------------------------------------------- time (03 §4)
static bool rtc_ok, rtc_osf, manual_time;
static uint64_t sntp_at_ms;                  // 0 = never synced
static std::atomic<bool> sntp_pending;
static time_t last_sntp;

static bool sntp_fresh() { return sntp_at_ms && mono_ms() - sntp_at_ms < 24ull * 3600 * 1000; }

static uint8_t bcd(uint8_t v) { return (v >> 4) * 10 + (v & 15); }
static uint8_t to_bcd(int v) { return (v / 10) << 4 | (v % 10); }
static int64_t utc_from(int y, int mon, int d, int h, int mi, int s) {   // days_from_civil, no timegm on newlib
  y -= mon <= 2;
  const int era = y / 400, yoe = y - era * 400, doy = (153 * (mon + (mon > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const int64_t days = era * 146097LL + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  return days * 86400 + h * 3600 + mi * 60 + s;
}
static bool rtc_regs(uint8_t reg, uint8_t* out, uint8_t n) {
  Wire.beginTransmission(0x68);
  Wire.write(reg);
  if (Wire.endTransmission() != 0 || Wire.requestFrom((uint8_t)0x68, n) != n) return false;
  for (int i = 0; i < n; i++) out[i] = Wire.read();
  return true;
}
static bool rtc_read(int64_t& utc, bool& osf) {
  uint8_t r[7], status;
  if (!rtc_regs(0, r, 7) || !rtc_regs(0x0f, &status, 1)) return false;
  osf = status & 0x80;
  utc = utc_from(2000 + bcd(r[6]), bcd(r[5] & 0x1f), bcd(r[4]), bcd(r[2] & 0x3f), bcd(r[1]), bcd(r[0] & 0x7f));
  return true;
}
static void rtc_write(time_t t) {
  struct tm tm;
  gmtime_r(&t, &tm);
  Wire.beginTransmission(0x68);
  Wire.write((uint8_t)0);
  for (int v : {tm.tm_sec, tm.tm_min, tm.tm_hour, tm.tm_wday + 1, tm.tm_mday, tm.tm_mon + 1, tm.tm_year % 100}) Wire.write(to_bcd(v));
  Wire.endTransmission();
  uint8_t status;
  if (!rtc_regs(0x0f, &status, 1)) return;
  Wire.beginTransmission(0x68);
  Wire.write((uint8_t)0x0f);
  Wire.write((uint8_t)(status & ~0x80));                             // clear the oscillator-stop flag
  Wire.endTransmission();
}
static int64_t anchor_utc;                   // the clock as last set by a source we took: SNTP overwrites the system one before we can judge it
static uint64_t anchor_at;
static void anchor(int64_t utc) { anchor_utc = utc; anchor_at = mono_ms(); }
static void set_clock(int64_t utc) { timeval tv{(time_t)utc, 0}; settimeofday(&tv, nullptr); anchor(utc); }

static void rtc_poll() {
  int64_t utc; bool osf;
  const bool ok = rtc_read(utc, osf);
  Lock l;
  g_rtc_present |= ok;
  rtc_osf = ok && osf;
  rtc_ok = ok && !osf && utc >= TANKCTL_BUILD_UTC && utc < 4102444800LL;
  if (rtc_ok && !sntp_fresh() && !manual_time && llabs(utc - (int64_t)time(nullptr)) > 1) set_clock(utc);
  else if (rtc_ok && !sntp_fresh() && !manual_time) anchor(utc);
}

void time_sntp_synced() { sntp_pending = true; }
void time_set_manual(int64_t utc) {
  if (g_rtc_present) rtc_write(utc);                    // or a wrong RTC comes back at the next boot
  Lock l;
  set_clock(utc);
  manual_time = true;
  g_core.time_manual();
  tick_locked();
}

static void handle_sntp() {
  if (!sntp_pending.exchange(false)) return;
  const time_t now = time(nullptr);                     // SNTP has already set the system clock
  const int64_t own = anchor_at ? anchor_utc + (int64_t)((mono_ms() - anchor_at) / 1000) : now;
  int64_t rtc = own; bool osf;
  if (g_rtc_present) rtc_read(rtc, osf);
  { Lock l;
    const bool trusted = g_core.time_trusted();
    if (!tankctl::tt_sntp_ok(trusted, now, own, TANKCTL_BUILD_UTC)) {
      if (trusted) g_core.time_sntp(now, own);          // stays trusted and reports rtc_drift_large; the hub answers with POST /time
      if (anchor_at) set_clock(own);
      return;
    }
    sntp_at_ms = mono_ms(); last_sntp = now; anchor(now); g_core.time_sntp(now, rtc); }
  if (g_rtc_present) { rtc_write(now); rtc_poll(); }
}

// ---------------------------------------------------------------- control tick
static OvMeta ov_meta[8];
static TaskHandle_t control_handle;
static uint32_t last_cut_latch;

void control_wake() { if (control_handle) xTaskNotifyGive(control_handle); }
int relay_index(const char* name) {
  for (int i = 0; i < g_cfg.core.n_relays; i++) if (!strcmp(g_cfg.core.relays[i].name, name)) return i;
  return -1;
}
bool relay_latched(int i) { return g_core.relay(i).latched || (cut_latch & (1u << i)); }
bool control_busy() {
  Lock l;
  for (int i = 0; i < g_cfg.core.n_relays; i++) if (relay_latched(i) || g_core.relay(i).override_active) return true;
  return false;
}

static const char* const REASONS[] = {"cutoff_latched", "config_invalid", "override", "manual_hold", "fail_safe", "schedule", "default"};

static bool out_on[8], out_latched[8], out_seen[8];
static const char* out_reason[8];
static uint64_t on_since[8], changed_at[8];

void relay_json(int i, JsonObject o) {
  const auto& s = g_cfg.core.relays[i];
  const uint64_t now = mono_ms();
  o["on"] = out_on[i];
  o["reason"] = out_reason[i] ? out_reason[i] : "default";
  o["mode"] = s.manual ? "manual" : "auto";
  o["latched"] = out_latched[i];
  const uint32_t on_for = out_on[i] ? (now - on_since[i]) / 1000 : 0;
  o["on_for_s"] = on_for;
  const uint32_t ceiling = relay_ceiling_s(s);
  if (ceiling) o["ceiling_s"] = ceiling; else o["ceiling_s"] = nullptr;
  if (ceiling && out_on[i]) o["ceiling_remaining_s"] = ceiling > on_for ? ceiling - on_for : 0;
  else o["ceiling_remaining_s"] = nullptr;
  const OvMeta& m = ov_meta[i];
  if (g_core.relay(i).override_active) {
    JsonObject v = o["override"].to<JsonObject>();
    v["state"] = g_core.relay(i).on ? "on" : "off";
    v["ttl_s"] = m.ttl_s;
    v["remaining_s"] = m.until_ms > now ? (m.until_ms - now + 500) / 1000 : 0;
    v["source"] = (const char*)m.source;
    if (m.id[0]) v["id"] = (const char*)m.id; else v["id"] = nullptr;
  } else o["override"] = nullptr;
}

// Core events -> event ring.
static void collect() {
  tankctl::Event e[kMaxEvents];
  const int n = g_core.drain(e, kMaxEvents);
  for (int k = 0; k < n; k++) {
    JsonDocument d;
    const int i = e[k].relay;
    const char* name = i >= 0 && i < g_cfg.core.n_relays ? g_cfg.core.relays[i].name : "";
    if (i >= 0) d["relay"] = name;
    switch (e[k].type) {
      case EvType::RelayChanged: d["on"] = e[k].on; d["reason"] = REASONS[e[k].reason]; emit_event("relay_changed", d); break;
      case EvType::OverrideStarted:
        d["state"] = e[k].on ? "on" : "off"; d["ttl_s"] = ov_meta[i].ttl_s; d["source"] = (const char*)ov_meta[i].source;
        emit_event("override_started", d); break;
      case EvType::OverrideEnded: d["reason"] = e[k].reason ? "cancelled" : "expired"; emit_event("override_ended", d); break;
      case EvType::CutoffTripped: d["source"] = "core"; d["ceiling_s"] = relay_ceiling_s(g_cfg.core.relays[i]); emit_event("cutoff_tripped", d); break;
      case EvType::CutoffRearmed: cut_latch &= ~(1u << i); cut_restart |= 1u << i; emit_event("cutoff_rearmed", d); break;
      case EvType::TimeTrusted: d["source"] = sntp_fresh() ? "sntp" : manual_time ? "manual" : "rtc"; emit_event("time_trusted", d); break;
      case EvType::TimeUntrusted: emit_event("time_untrusted", d); break;
      case EvType::TimeCorrected: emit_event("time_corrected", d); break;
      case EvType::RtcDriftLarge: emit_event("rtc_drift_large", d); break;
      case EvType::ConfigApplied: d["rev"] = g_cfg.rev; d["hash"] = (const char*)g_cfg_hash.c_str(); emit_event("config_applied", d); break;
    }
  }
}

void tick_locked() {
  const time_t utc = time(nullptr);
  struct tm local;
  localtime_r(&utc, &local);
  RtcReading rtc{false, false, false, (int64_t)utc};
  if (rtc_ok || sntp_fresh() || manual_time) rtc.read_ok = true;          // 03 §4: RTC, else SNTP < 24 h, else nothing
  else if (rtc_osf) rtc = {true, true, true, 0};
  const uint64_t now = mono_ms();
  g_core.tick({now, rtc, TANKCTL_BUILD_UTC, local.tm_hour * 3600 + local.tm_min * 60 + local.tm_sec, (uint8_t)((local.tm_wday + 6) % 7)});
  collect();                                                               // may clear cutoff latches (re-arm)

  const uint32_t latch = cut_latch;
  const tc::PinTable& pins = *live_pins.load();
  if (!g_cfg.rev) for (int i = 0; i < pins.n; i++) write_pin(pins.p[i], pins.p[i].fail_safe_on && !(latch & (1u << i)));
  for (int i = 0; i < g_cfg.core.n_relays; i++) {
    const auto& st = g_core.relay(i);
    const bool cut = latch & (1u << i);
    const bool urgent = cut || st.latched || st.reason == Reason::FailSafe || st.reason == Reason::ConfigInvalid;
    const bool on = tc::next_output(st.on && !cut, out_on[i], out_seen[i], now - changed_at[i], g_cfg.min_on_s[i], g_cfg.min_off_s[i], urgent);
    if (!out_seen[i] || on != out_on[i]) changed_at[i] = now;
    if (i < pins.n) write_pin(pins.p[i], on);
    const bool latched = st.latched || cut;
    const char* reason = latched ? "cutoff_latched" : REASONS[(int)st.reason];
    if (on && !(out_seen[i] && out_on[i])) on_since[i] = now;
    const bool changed = !out_seen[i] || on != out_on[i] || reason != out_reason[i] || latched != out_latched[i];
    out_on[i] = on; out_reason[i] = reason; out_latched[i] = latched; out_seen[i] = true;
    if (cut && !(last_cut_latch & (1u << i)) && !st.latched) {
      JsonDocument d;
      d["relay"] = (const char*)g_cfg.core.relays[i].name; d["core_on"] = st.on; d["task_on"] = false;
      emit_event("cutoff_disagreement", d);
    }
    if (changed) {
      JsonDocument d;
      JsonObject o = d.to<JsonObject>();
      o["name"] = (const char*)g_cfg.core.relays[i].name;
      relay_json(i, o);
      std::string s;
      serializeJson(d, s);
      ws_publish("relay", s, false);
    }
  }
  last_cut_latch = latch;
}

static void control_task(void*) {
  esp_task_wdt_add(nullptr);
  for (;;) {
    uint32_t wait = 1000;                              // wake exactly when an override runs out (they can be a few seconds)
    {
      Lock l;
      tick_locked();
      const uint64_t now = mono_ms();
      for (int i = 0; i < g_cfg.core.n_relays; i++)
        if (g_core.relay(i).override_active && ov_meta[i].until_ms > now && ov_meta[i].until_ms - now < wait) wait = ov_meta[i].until_ms - now;
    }
    g_control_ticks++;
    esp_task_wdt_reset();
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(wait) + 1);
  }
}
void control_start() { xTaskCreatePinnedToCore(control_task, "control", 8192, nullptr, 20, &control_handle, 1); }

void apply_config(const tc::DeviceCfg& c, const std::string& json, const std::string& hash) {
  feeder_release(c.feeder.gpio);                       // before Lock: a running sweep needs it to finish
  Lock l;
  collect();                                           // pending events belong to the old relay names
  bool keep[8] = {};
  for (int i = 0; i < 8; i++)                          // same rule as Core::apply_config
    keep[i] = i < g_cfg.core.n_relays && i < c.core.n_relays && !strcmp(g_cfg.core.relays[i].name, c.core.relays[i].name);
  change_pins(c.pins);
  g_cfg = c; g_cfg_json = json; g_cfg_hash = hash;
  setenv("TZ", g_cfg.tz, 1);
  tzset();
  for (int i = 0; i < 8; i++) if (!keep[i]) { ov_meta[i] = OvMeta{}; out_seen[i] = false; }
  g_temp = g_tds = SensorValue{};
  for (int i = 0; i < c.core.n_sensors; i++)           // only fitted sensors exist; invalid until first read
    (c.core.sensors[i].kind == SensorKind::Ds18b20 ? g_temp : g_tds) = SensorValue{true, false, 0, mono_ms(), 0};
  feeder_rest(c.feeder.gpio);                          // after change_pins: a pin freed by a relay may now be the feeder's
  g_core.apply_config(g_cfg.core);                     // already validated by parse_config
  tick_locked();
}

OvRes override_set(int i, bool on, uint32_t ttl_s, const char* id, const char* source, bool rearm) {
  Lock l;
  if ((cut_latch & (1u << i)) && !g_core.relay(i).latched) {   // latched by the cutoff task only
    if (!rearm) return OvRes::Latched;
    cut_latch &= ~(1u << i);
  }
  uint32_t h = 0;                                      // idempotency key for the core: FNV-1a of the id
  if (id[0]) { h = 2166136261u; for (const char* c = id; *c; c++) h = (h ^ (uint8_t)*c) * 16777619u; if (!h) h = 1; }
  const uint64_t now = mono_ms();
  const OvRes r = g_core.set_override(i, on, ttl_s, h, rearm, now);
  if (r == OvRes::Started || r == OvRes::Replaced) {
    OvMeta& m = ov_meta[i];
    strlcpy(m.id, id, sizeof m.id);
    strlcpy(m.source, source, sizeof m.source);
    m.ttl_s = ttl_s;
    m.until_ms = now + (uint64_t)ttl_s * 1000;
  }
  tick_locked();
  control_wake();
  return r;
}
bool override_cancel(int i) {
  Lock l;
  const bool was = g_core.cancel_override(i);
  tick_locked();
  return was;
}
bool relay_rearm(int i) {
  Lock l;
  const bool task = cut_latch & (1u << i);
  cut_latch &= ~(1u << i);
  const bool core = g_core.rearm(i);
  tick_locked();
  return task || core;
}

// ---------------------------------------------------------------- state / info
void info_json(JsonObject o) {
  o["id"] = (const char*)g_device_id.c_str();
  o["mac"] = (const char*)g_mac.c_str();
  o["fw"] = TANKCTL_FW;
  o["build"] = iso_utc(TANKCTL_BUILD_UTC);
  o["schema"] = 1;
  o["api"] = 1;
  JsonArray caps = o["capabilities"].to<JsonArray>();
  for (const char* c : {"relays", "ds18b20", "tds", "ota", "history", "ws"}) caps.add(c);
  o["enrolled"] = store_accepted();
  o["boot_id"] = g_boot_id;
  o["provisioning"] = g_portal;
}

static const char* reset_reason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power_on";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    default: return "other";
  }
}

static void sensor_json(JsonObject sensors, const char* key, const SensorValue& v, const char* unit) {
  if (!v.present) return;
  JsonObject s = sensors[key].to<JsonObject>();
  if (v.valid) s["value"] = v.value; else s["value"] = nullptr;
  s["valid"] = v.valid;
  s["age_s"] = (mono_ms() - v.at_ms) / 1000;
  s["unit"] = unit;
}

void state_json(JsonObject o) {
  const time_t utc = time(nullptr);
  o["schema"] = 1;
  o["boot_id"] = g_boot_id;
  o["uptime_s"] = mono_ms() / 1000;
  o["fw"] = TANKCTL_FW;
  JsonObject t = o["time"].to<JsonObject>();
  t["trusted"] = g_core.time_trusted();
  t["source"] = sntp_fresh() ? "sntp" : rtc_ok ? "rtc" : manual_time ? "manual" : "none";
  t["utc"] = iso_utc(utc);
  struct tm lt; char b[40];
  localtime_r(&utc, &lt);
  strftime(b, sizeof b, "%Y-%m-%dT%H:%M:%S%z", &lt);
  std::string local = b;
  if (local.size() > 5) local.insert(local.size() - 2, ":");
  t["local"] = local;
  t["tz"] = g_cfg.rev ? g_cfg.tz : "UTC0";
  if (last_sntp) t["last_sntp_utc"] = iso_utc(last_sntp);
  JsonObject c = o["config"].to<JsonObject>();
  c["rev"] = g_cfg.rev;
  if (g_cfg.rev) c["hash"] = (const char*)g_cfg_hash.c_str(); else c["hash"] = nullptr;
  c["valid"] = g_cfg.rev > 0;
  JsonObject relays = o["relays"].to<JsonObject>();
  for (int i = 0; i < g_cfg.core.n_relays; i++) relay_json(i, relays[g_cfg.core.relays[i].name].to<JsonObject>());
  JsonObject sensors = o["sensors"].to<JsonObject>();
  sensor_json(sensors, "water_temp", g_temp, "C");
  sensor_json(sensors, "tds", g_tds, "ppm");
  if (g_tds.present) sensors["tds"]["raw_mv"] = g_tds.raw_mv;
  JsonObject h = o["health"].to<JsonObject>();
  h["free_heap"] = ESP.getFreeHeap();
  h["min_free_heap"] = ESP.getMinFreeHeap();
  h["reset_reason"] = reset_reason();
  h["boot_count"] = g_boot_count;
  h["warnings"].to<JsonArray>();
}

// ---------------------------------------------------------------- sensors + housekeeping
static OneWire wire1(23);
static DallasTemperature ds(&wire1);

struct Validity { int bad, good; bool invalid; };
static void track(Validity& v, const char* id, bool ok) {             // 3 bad -> sensor_invalid, 2 good -> sensor_ok
  if (ok) { v.bad = 0; if (v.invalid && ++v.good >= 2) v.invalid = false; else return; }
  else { v.good = 0; if (v.invalid || ++v.bad < 3) return; v.invalid = true; }
  JsonDocument d;
  d["sensor"] = id;
  emit_event(v.invalid ? "sensor_invalid" : "sensor_ok", d);
}

static void read_sensors() {
  static Validity vt, vd;
  int temp_i = -1, tds_i = -1;
  tc::DeviceCfg c;
  { Lock l; c = g_cfg; }
  for (int i = c.core.n_sensors - 1; i >= 0; i--) (c.core.sensors[i].kind == SensorKind::Ds18b20 ? temp_i : tds_i) = i;
  if (temp_i < 0) vt = {};                             // unfitted: forget it, so nothing is ever reported about it
  if (tds_i < 0) vd = {};
  if (temp_i >= 0) {
    ds.requestTemperatures();                                          // blocks ~750 ms, in this task only
    float t = ds.getTempCByIndex(0);
    const bool ok = t > -126 && t != 85.0f && (t += c.offset_c[temp_i]) >= c.temp_min_c && t <= c.temp_max_c;
    Lock l;
    if (g_cfg.rev != c.rev) return;                    // reconfigured while reading
    g_temp = {true, ok, t, mono_ms(), 0};
    track(vt, c.core.sensors[temp_i].id, ok);
  }
  if (tds_i >= 0) {
    int mv[16];
    for (int& v : mv) { v = analogReadMilliVolts(c.core.sensors[tds_i].gpio); delay(5); }
    std::sort(mv, mv + 16);
    const int raw = (mv[7] + mv[8]) / 2;
    const bool needs_temp = c.core.sensors[tds_i].temp_from[0];
    Lock l;
    if (g_cfg.rev != c.rev) return;
    const bool ok = raw > 5 && raw < 3050 && (!needs_temp || g_temp.valid);
    const float v = raw / 1000.0f / (needs_temp ? 1.0f + 0.02f * (g_temp.value - 25.0f) : 1.0f);
    g_tds = {true, ok, roundf(c.k[tds_i] * (133.42f * v * v * v - 255.86f * v * v + 857.39f * v)), mono_ms(), raw};
    track(vd, c.core.sensors[tds_i].id, ok);
  }
}

static void sample_frame() {
  JsonDocument d;
  { Lock l;
    auto add = [&](const char* key, const SensorValue& v) {
      if (!v.present) return;
      if (v.valid) d[key]["v"] = v.value; else d[key]["v"] = nullptr;
      d[key]["valid"] = v.valid;
    };
    add("water_temp", g_temp);
    add("tds", g_tds);
    d["rssi"] = WiFi.RSSI();
  }
  std::string s;
  serializeJson(d, s);
  ws_publish("sample", s, true);
}

static void history_add() {
  Lock l;
  if (!g_core.time_trusted()) return;                  // boot-relative samples are no use to the hub
  if (!g_temp.present && !g_tds.present) return;       // no sensors fitted: there is no history
  Sample& x = hist[hist_n++ % 1440];
  x.t = time(nullptr);
  x.flags = (!g_temp.present ? 0x10 : g_temp.valid ? 0 : 1) | (!g_tds.present ? 0x20 : g_tds.valid ? 0 : 2);
  x.temp_c100 = g_temp.valid ? (int16_t)lroundf(g_temp.value * 100) : 0;
  x.tds = g_tds.valid ? (uint16_t)g_tds.value : 0;
}

static void io_task(void*) {
  ds.begin();
  ds.setWaitForConversion(true);
  uint32_t s = 0;
  bool heap_warned = false;
  for (;;) {
    handle_sntp();
    if (s && s % tc::rtc_poll_every_s(rtc_ok, g_rtc_present) == 0) rtc_poll();
    if (s % 10 == 0) { read_sensors(); sample_frame(); }
    if (s % 60 == 30) history_add();
    if (s % 10 == 5) {
      const uint32_t heap = ESP.getFreeHeap();
      if (heap < 60000 && !heap_warned) { JsonDocument d; d["free"] = heap; d["min"] = ESP.getMinFreeHeap(); emit_event("heap_low", d); }
      heap_warned = heap < 60000;
      if (heap < 20000) esp_restart();                 // last resort (03 §16)
    }
    s++;
    vTaskDelay(pdMS_TO_TICKS(1000));
  }
}

void io_start() {
  Wire.begin(21, 22);
  rtc_poll();                                          // before the first tick, so a good RTC gives the schedule at once
  xTaskCreatePinnedToCore(io_task, "io", 6144, nullptr, 8, nullptr, 0);
}

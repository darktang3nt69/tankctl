#include "tankctl/c_api.h"
#include "tankctl/core.h"
#include <cstring>
using namespace tankctl;
struct tc_core : Core {};

// Python mirrors these numbers (sim/tankctl_core.py); fail the build if the enums drift.
static_assert((int)Kind::Generic == 4 && (int)Reason::Default == 6 && (int)EvType::ConfigApplied == 9 &&
              (int)OvRes::NoRelay == 5 && (int)Err::TempFromMissing == 6, "update sim/tankctl_core.py");

static void copy_str(char* dst, const char* src, size_t n) { strncpy(dst, src, n - 1); dst[n - 1] = 0; }

static Config to_cfg(const tc_config* in) {
  Config c{};
  c.n_relays = in->n_relays > kMaxRelays ? kMaxRelays : in->n_relays;
  c.n_sensors = in->n_sensors > 4 ? 4 : in->n_sensors;
  c.ack_generic_unbounded = in->ack_generic_unbounded;
  for (int i = 0; i < c.n_relays; i++) {
    const tc_relay& r = in->relays[i]; RelaySpec& o = c.relays[i];
    copy_str(o.name, r.name, sizeof o.name);
    o.kind = (Kind)r.kind; o.gpio = r.gpio; o.ceiling_s = r.ceiling_s; o.has_schedule = r.has_schedule;
    o.sched.n = r.n_windows > 4 ? 4 : r.n_windows;
    for (int w = 0; w < o.sched.n; w++) o.sched.w[w] = {r.w[w].on_min, r.w[w].off_min, r.w[w].days};
    o.default_on = r.default_on; o.fail_safe_on = r.fail_safe_on; o.manual = r.manual; o.manual_on = r.manual_on;
  }
  for (int i = 0; i < c.n_sensors; i++) {
    const tc_sensor& s = in->sensors[i]; SensorSpec& o = c.sensors[i];
    copy_str(o.id, s.id, sizeof o.id); copy_str(o.temp_from, s.temp_from, sizeof o.temp_from);
    o.kind = (SensorKind)s.kind; o.gpio = s.gpio;
  }
  return c;
}

tc_core* tc_new(void) { return new tc_core(); }
void tc_free(tc_core* c) { delete c; }
int tc_apply_config(tc_core* c, const tc_config* cfg) { return c->apply_config(to_cfg(cfg)); }
int tc_validate(const tc_config* cfg, tc_err* out, int max) {
  CfgErr e[16]; const int n = validate(to_cfg(cfg), e, max < 16 ? max : 16);
  for (int i = 0; i < n; i++) out[i] = {(uint8_t)e[i].code, e[i].relay, e[i].sensor, e[i].window};
  return n;
}
void tc_tick(tc_core* c, uint64_t mono_ms, uint8_t ok, uint8_t lost, uint8_t osf, int64_t utc, int64_t build, int32_t sod, uint8_t dow) {
  c->tick({mono_ms, {(bool)ok, (bool)lost, (bool)osf, utc}, build, sod, dow});
}
int tc_relay_state(const tc_core* c, int i, tc_state* out) {
  if (i < 0 || i >= c->n_relays()) return 0;
  const RelayState& s = c->relay(i);
  *out = {s.on, (uint8_t)s.reason, s.latched, s.override_active};
  return 1;
}
int tc_drain(tc_core* c, tc_event* out, int max) {
  Event e[kMaxEvents]; const int n = c->drain(e, max < kMaxEvents ? max : kMaxEvents);
  for (int i = 0; i < n; i++) out[i] = {(uint8_t)e[i].type, e[i].relay, e[i].on, e[i].reason};
  return n;
}
int tc_set_override(tc_core* c, int r, uint8_t on, uint32_t ttl, uint32_t id, uint8_t rearm, uint64_t now) {
  return (int)c->set_override(r, on, ttl, id, rearm, now);
}
int tc_cancel_override(tc_core* c, int r) { return c->cancel_override(r); }
int tc_rearm(tc_core* c, int r) { return c->rearm(r); }
void tc_time_sntp(tc_core* c, int64_t sntp, int64_t rtc) { c->time_sntp(sntp, rtc); }
void tc_time_manual(tc_core* c) { c->time_manual(); }
int tc_time_trusted(const tc_core* c) { return c->time_trusted(); }
int tc_n_relays(const tc_core* c) { return c->n_relays(); }

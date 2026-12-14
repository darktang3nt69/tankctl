#include "tankctl/config.h"
#include <cstring>
namespace tankctl {
int validate(const Config& c, CfgErr* out, int max) {
  int n = 0;
  auto add = [&](Err code, int r, int s, int w) { if (n < max) out[n++] = {code, (int8_t)r, (int8_t)s, (int8_t)w}; };

  for (int i = 0; i < c.n_relays; i++) {
    const RelaySpec& r = c.relays[i];
    for (int j = 0; j < i; j++) if (!strcmp(c.relays[j].name, r.name)) { add(Err::DupRelayName, i, -1, -1); break; }
    for (int j = 0; j < i; j++) if (c.relays[j].gpio == r.gpio) { add(Err::DupGpio, i, -1, -1); break; }
    if (r.has_schedule)
      for (int w = 0; w < r.sched.n; w++) if (r.sched.w[w].on_min == r.sched.w[w].off_min) add(Err::WindowEqual, i, -1, w);
    const uint32_t hard = hard_limit_s(r.kind);
    if (r.ceiling_s == 0) { if (hard && !(r.kind == Kind::Generic && c.ack_generic_unbounded)) add(Err::CeilingRequired, i, -1, -1); }
    else if (hard && r.ceiling_s > hard) add(Err::CeilingExceedsHard, i, -1, -1);
  }

  for (int k = 0; k < c.n_sensors; k++) {
    const SensorSpec& s = c.sensors[k];
    bool clash = false;
    for (int j = 0; j < c.n_relays; j++) clash |= c.relays[j].gpio == s.gpio;
    for (int j = 0; j < k; j++) clash |= c.sensors[j].gpio == s.gpio;
    if (clash) add(Err::DupGpio, -1, k, -1);
    for (int j = 0; j < k; j++) if (!strcmp(c.sensors[j].id, s.id)) { add(Err::DupSensorId, -1, k, -1); break; }
    if (s.temp_from[0]) {
      bool found = false;
      for (int j = 0; j < c.n_sensors; j++) found |= c.sensors[j].kind == SensorKind::Ds18b20 && !strcmp(c.sensors[j].id, s.temp_from);
      if (!found) add(Err::TempFromMissing, -1, k, -1);
    }
  }
  return n;
}
}

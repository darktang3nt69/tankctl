#include "test.h"
#include "tankctl/arbitration.h"
using namespace tankctl;

// Light: schedule 14:00-20:00 daily, default off, fail-safe off. Pump-like variants flip the bools.
static RelayCfg cfg() { return {false, false, false, false, true, {{{840, 1200, 127}}, 1}}; }
static RelayCtx ctx() { return {false, true, false, false, true, 15 * 3600, 2}; }   // trusted, Wed 15:00, in window
static void expect(const RelayCfg& c, const RelayCtx& x, bool on, Reason r, int line) {
  Decision d = arbitrate(c, x); ++g_n;
  if (d.on != on || d.reason != r) { ++g_fail; std::printf("FAIL line %d: got on=%d reason=%d, want on=%d reason=%d\n", line, d.on, (int)d.reason, on, (int)r); }
}
#define EXPECT(c, x, on, r) expect(c, x, on, r, __LINE__)

int main() {
  // A1: each level beats everything below it. Start with all conditions true and peel from the top.
  RelayCfg c = cfg(); c.manual = true; c.manual_on = true; c.fail_safe_on = true;
  RelayCtx x = ctx(); x.latched = true; x.config_valid = false; x.override_active = true; x.override_on = true; x.time_trusted = false;
  EXPECT(c, x, false, Reason::CutoffLatched);
  x.latched = false;       EXPECT(c, x, true,  Reason::ConfigInvalid);   // fail_safe_on = true
  x.config_valid = true;   EXPECT(c, x, true,  Reason::Override);
  x.override_active = false; EXPECT(c, x, true, Reason::ManualHold);
  c.manual = false;        EXPECT(c, x, true,  Reason::FailSafe);         // schedule exists, time untrusted
  x.time_trusted = true;   EXPECT(c, x, true,  Reason::Schedule);         // 15:00 in window
  x.sod_s = 21 * 3600;     EXPECT(c, x, false, Reason::Schedule);
  c.has_schedule = false; c.default_on = true; EXPECT(c, x, true, Reason::Default);

  // A2/A3: override value wins in both directions, including while time is untrusted
  c = cfg(); x = ctx(); x.override_active = true; x.override_on = false; EXPECT(c, x, false, Reason::Override);
  x.time_trusted = false; x.override_on = true; EXPECT(c, x, true, Reason::Override);

  // A3: untrusted time + schedule -> fail-safe value (both polarities); no schedule -> default still applies
  c = cfg(); x = ctx(); x.time_trusted = false;
  c.fail_safe_on = false; EXPECT(c, x, false, Reason::FailSafe);
  c.fail_safe_on = true;  EXPECT(c, x, true,  Reason::FailSafe);
  c.has_schedule = false; c.default_on = false; EXPECT(c, x, false, Reason::Default);

  // A4: manual hold ignores the clock; hold off beats an in-window schedule
  c = cfg(); c.manual = true; c.manual_on = false; x = ctx(); EXPECT(c, x, false, Reason::ManualHold);
  x.time_trusted = false; c.manual_on = true; EXPECT(c, x, true, Reason::ManualHold);

  // A5: latch beats a fresh in-window schedule and an explicit override-on
  c = cfg(); x = ctx(); x.latched = true; EXPECT(c, x, false, Reason::CutoffLatched);
  x.override_active = true; x.override_on = true; EXPECT(c, x, false, Reason::CutoffLatched);
  return DONE();
}

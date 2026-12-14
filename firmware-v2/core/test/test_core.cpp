// Golden-sequence tests: drive Core with 1 s ticks over simulated days and assert on relay state + events.
#include "test.h"
#include "tankctl/core.h"
#include <cstring>
using namespace tankctl;
enum { MON, TUE, WED, THU, FRI, SAT, SUN };
static const int64_t BUILD = 1767225600, UTC0 = 1797000000;
static int32_t HMS(int h, int m, int s = 0) { return h * 3600 + m * 60 + s; }

static Config cfg(uint32_t light_ceiling, RelaySpec light_override = {}) {   // light 14:00-20:00 + always-on pump (fail-safe on)
  Config c{};
  c.n_relays = 2;
  c.relays[0] = {"light", Kind::Light, 26, light_ceiling, true, {{{840, 1200, 127}}, 1}};
  c.relays[1] = {"pump", Kind::Pump, 27, 0, false, {}, true, true};
  (void)light_override;
  return c;
}

struct Sim {
  mutable Core core; uint64_t t = 0; int32_t sod0; uint8_t dow0; bool rtc_good = true;
  mutable Event log[4096]; mutable int n = 0;
  Sim(int32_t sod, uint8_t dow) : sod0(sod), dow0(dow) {}
  void flush() const {                                  // collect events from tick() AND from API calls made between ticks
    Event e[32]; int k = core.drain(e, 32);
    for (int i = 0; i < k && n < 4096; i++) log[n++] = e[i];
  }
  void step() {
    int64_t tot = sod0 + (int64_t)t;
    TickIn in{t * 1000, {true, !rtc_good, false, UTC0 + (int64_t)t}, BUILD, (int32_t)(tot % 86400), (uint8_t)((dow0 + tot / 86400) % 7)};
    core.tick(in); t++; flush();
  }
  void steps(int k) { while (k-- > 0) step(); }
  int cnt(EvType ty, int relay = -99) const { flush(); int c = 0; for (int i = 0; i < n; i++) c += log[i].type == ty && (relay == -99 || log[i].relay == relay); return c; }
};

int main() {
  // --- Normal day: light follows 14:00-20:00, pump stays on, relay_changed fires only on real changes
  {
    Sim s(HMS(13, 59), WED);
    CHECK(s.core.apply_config(cfg(23400)));
    s.step();
    CHECK(s.core.time_trusted() && s.core.n_relays() == 2);
    CHECK(!s.core.relay(0).on && s.core.relay(0).reason == Reason::Schedule);
    CHECK(s.core.relay(1).on && s.core.relay(1).reason == Reason::Default);
    CHECK(s.cnt(EvType::TimeTrusted) == 1);
    s.steps(59);                       // up to 13:59:59 evaluated
    CHECK(!s.core.relay(0).on);
    s.step();                          // 14:00:00
    CHECK(s.core.relay(0).on);
    s.steps(6 * 3600 - 1);             // through 19:59:59
    CHECK(s.core.relay(0).on);
    s.step();                          // 20:00:00
    CHECK(!s.core.relay(0).on);
    CHECK(s.cnt(EvType::RelayChanged, 0) == 3);   // initial off, on at 14:00, off at 20:00
    CHECK(s.cnt(EvType::RelayChanged, 1) == 1);   // pump: initial only
    CHECK(s.cnt(EvType::CutoffTripped) == 0);
  }

  // --- Ceiling trips after exactly `ceiling` seconds on, latches through the rest of the window, releases on next day's on-edge
  {
    Sim s(HMS(13, 59), WED);
    s.core.apply_config(cfg(3600));
    s.steps(60);                       // 13:59:00..13:59:59
    s.step();                          // 14:00:00: on, counter starts
    CHECK(s.core.relay(0).on);
    s.steps(3599);                     // 14:00:01..14:59:59
    CHECK(s.core.relay(0).on && s.cnt(EvType::CutoffTripped) == 0);
    s.step();                          // 15:00:00: 3600 s on
    CHECK(s.cnt(EvType::CutoffTripped, 0) == 1);
    CHECK(!s.core.relay(0).on && s.core.relay(0).latched && s.core.relay(0).reason == Reason::CutoffLatched);
    s.steps(5 * 3600);                 // past 20:00: still latched, no extra events
    CHECK(s.core.relay(0).latched && s.cnt(EvType::CutoffTripped) == 1);
    CHECK(s.cnt(EvType::RelayChanged, 0) == 3);   // initial off, on, latched-off
    while (s.sod0 + (int64_t)s.t < 86400 + HMS(14, 0, 0) + 1) s.step();   // through the tick evaluated at next day 14:00:00
    CHECK(s.cnt(EvType::CutoffRearmed, 0) == 1);
    CHECK(s.core.relay(0).on && !s.core.relay(0).latched && s.core.relay(0).reason == Reason::Schedule);
  }

  // --- Override: TTL on monotonic clock, beats the schedule, ends exactly once, schedule resumes
  {
    Sim s(HMS(9, 59, 50), WED);
    s.core.apply_config(cfg(23400));
    s.steps(10);                       // 09:59:59 evaluated
    CHECK(s.core.set_override(0, true, 600, 1, false, s.t * 1000) == OvRes::Started);
    s.step();                          // 10:00:00
    CHECK(s.core.relay(0).on && s.core.relay(0).reason == Reason::Override && s.core.relay(0).override_active);
    s.steps(599);
    CHECK(s.core.relay(0).on);
    s.step();                          // TTL reached
    CHECK(!s.core.relay(0).on && s.core.relay(0).reason == Reason::Schedule && !s.core.relay(0).override_active);
    CHECK(s.cnt(EvType::OverrideStarted, 0) == 1 && s.cnt(EvType::OverrideEnded, 0) == 1);
    CHECK(s.core.set_override(9, true, 60, 1, false, 0) == OvRes::NoRelay);
    CHECK(s.core.set_override(0, true, 0, 1, false, 0) == OvRes::BadTtl);
    CHECK(s.core.set_override(0, false, 600, 2, false, s.t * 1000) == OvRes::Started);
    CHECK(s.core.cancel_override(0) && !s.core.cancel_override(0));
    s.step();
    CHECK(s.cnt(EvType::OverrideEnded, 0) == 2 && s.core.relay(0).reason == Reason::Schedule);
  }

  // --- RTC lost: schedule suspended (fail-safe), overrides still honored, SNTP restores schedule
  {
    Sim s(HMS(16, 0), WED);
    s.core.apply_config(cfg(23400));
    s.steps(2);
    CHECK(s.core.relay(0).on && s.core.relay(0).reason == Reason::Schedule);
    s.rtc_good = false; s.step();
    CHECK(!s.core.time_trusted() && s.cnt(EvType::TimeUntrusted) == 1);
    CHECK(!s.core.relay(0).on && s.core.relay(0).reason == Reason::FailSafe);
    CHECK(s.core.relay(1).on);                                  // pump has no schedule: unaffected
    CHECK(s.core.set_override(0, true, 30, 3, false, s.t * 1000) == OvRes::Started);
    s.step();
    CHECK(s.core.relay(0).on && s.core.relay(0).reason == Reason::Override);
    s.steps(30);
    CHECK(!s.core.relay(0).on && s.core.relay(0).reason == Reason::FailSafe);
    s.core.time_sntp(UTC0 + (int64_t)s.t, 946684800); s.rtc_good = true;
    CHECK(s.cnt(EvType::TimeTrusted) == 2);                     // initial + recovery
    s.step();
    CHECK(s.core.time_trusted() && s.core.relay(0).on && s.core.relay(0).reason == Reason::Schedule);
    s.core.time_sntp(UTC0 + (int64_t)s.t + 7, UTC0 + (int64_t)s.t);
    CHECK(s.cnt(EvType::TimeCorrected) == 1);
    s.core.time_sntp(UTC0 + (int64_t)s.t + 700, UTC0 + (int64_t)s.t);
    CHECK(s.cnt(EvType::RtcDriftLarge) == 1);
  }

  // --- Latch: override refused unless rearm=true, which re-arms atomically
  {
    Sim s(HMS(12, 0), WED);
    Config c = cfg(60); c.relays[0].sched.w[0] = {0, 1439, 127};   // on all day, 60 s ceiling
    s.core.apply_config(c);
    s.steps(61);
    CHECK(s.core.relay(0).latched && !s.core.relay(0).on);
    CHECK(s.core.set_override(0, true, 30, 1, false, s.t * 1000) == OvRes::Latched);
    CHECK(s.core.set_override(0, true, 30, 1, true, s.t * 1000) == OvRes::Started);
    CHECK(s.cnt(EvType::CutoffRearmed, 0) == 1);
    s.step();
    CHECK(s.core.relay(0).on && s.core.relay(0).reason == Reason::Override && !s.core.relay(0).latched);
    CHECK(!s.core.rearm(0) && s.core.rearm(0) == false);        // nothing latched now
  }

  // --- Config: invalid rejected, old kept; applying keeps runtime only for same-named relays
  {
    Sim s(HMS(9, 0), WED);
    s.core.apply_config(cfg(23400));
    Config bad = cfg(23400); bad.relays[1].gpio = 26;            // duplicate gpio
    CHECK(!s.core.apply_config(bad) && s.core.n_relays() == 2);
    s.core.set_override(0, true, 600, 1, false, 0);
    Config c2 = cfg(23400); c2.relays[0].sched.w[0] = {0, 100, 127};
    CHECK(s.core.apply_config(c2));
    s.step();
    CHECK(s.core.relay(0).reason == Reason::Override);           // same name 'light': override survives a config change
    Config c3 = cfg(23400); strcpy(c3.relays[0].name, "lamp");
    s.core.apply_config(c3); s.step();
    CHECK(s.core.relay(0).reason == Reason::Schedule);           // renamed => treated as new relay, runtime reset
    CHECK(s.cnt(EvType::ConfigApplied) == 3);
  }

  // --- No config: tick is a no-op
  { Sim s(0, MON); s.steps(5); CHECK(s.core.n_relays() == 0 && s.n == 1 /*TimeTrusted only*/); }
  return DONE();
}

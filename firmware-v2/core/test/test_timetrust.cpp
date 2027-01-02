#include "test.h"
#include "tankctl/timetrust.h"
using namespace tankctl;
#define S(x) ((uint64_t)(x) * 1000)
static const int64_t BUILD = 1767225600;      // 2026-01-01
static const int64_t NOW   = 1797000000;      // late 2026
static RtcReading good(int64_t t = NOW) { return {true, false, false, t}; }

int main() {
  // T1: healthy RTC at boot -> trusted
  TimeTrust t{};
  CHECK(!t.trusted);
  CHECK(tt_rtc(t, good(), S(1), BUILD) == TimeEvt::Trusted && t.trusted);
  CHECK(tt_rtc(t, good(NOW + 60), S(61), BUILD) == TimeEvt::None && t.trusted);   // steady state: no event

  // T1: lost power / OSF at boot -> stays untrusted; only SNTP (or manual) restores
  TimeTrust l{};
  CHECK(tt_rtc(l, {true, true, false, NOW}, S(1), BUILD) == TimeEvt::None && !l.trusted);
  CHECK(tt_rtc(l, {true, false, true, NOW}, S(2), BUILD) == TimeEvt::None && !l.trusted);
  CHECK(tt_sntp(l, NOW + 5, 946684800) == TimeEvt::Trusted && l.trusted);        // garbage RTC value ignored

  // loss of trust while running
  CHECK(tt_rtc(t, {true, true, false, NOW}, S(100), BUILD) == TimeEvt::Untrusted && !t.trusted);
  CHECK(tt_manual(t) == TimeEvt::Trusted && t.trusted);                          // T4: transition is reported once
  CHECK(tt_manual(t) == TimeEvt::None);

  // T3: sanity failures
  TimeTrust s{};
  CHECK(tt_rtc(s, good(1704067200), S(1), BUILD) == TimeEvt::None && !s.trusted);   // 2024: year < 2025 (and before build)
  CHECK(tt_rtc(s, good(BUILD - 1), S(2), BUILD) == TimeEvt::None && !s.trusted);    // earlier than firmware build
  CHECK(tt_rtc(s, good(4102444800LL), S(3), BUILD) == TimeEvt::None && !s.trusted); // year 2100
  CHECK(tt_rtc(s, good(BUILD), S(4), BUILD) == TimeEvt::Trusted);                    // == build time is fine
  CHECK(tt_rtc(s, good(1704067200), S(5), BUILD) == TimeEvt::Untrusted);            // clock jumps back -> trust lost

  // read failures: tolerated 60 s, then untrusted
  TimeTrust f{};
  tt_rtc(f, good(), S(0), BUILD);
  CHECK(tt_rtc(f, {false, false, false, 0}, S(10), BUILD) == TimeEvt::None && f.trusted);
  CHECK(tt_rtc(f, {false, false, false, 0}, S(10) + 59999, BUILD) == TimeEvt::None && f.trusted);
  CHECK(tt_rtc(f, {false, false, false, 0}, S(70), BUILD) == TimeEvt::Untrusted && !f.trusted);
  tt_rtc(f, {false, false, false, 0}, S(80), BUILD);
  CHECK(tt_rtc(f, good(), S(90), BUILD) == TimeEvt::Trusted);                        // reads resume, sane -> trusted again
  TimeTrust g{};
  tt_rtc(g, good(), S(0), BUILD);
  tt_rtc(g, {false, false, false, 0}, S(10), BUILD);
  tt_rtc(g, good(), S(20), BUILD);                                                   // a good read resets the failure timer
  tt_rtc(g, {false, false, false, 0}, S(30), BUILD);
  CHECK(tt_rtc(g, {false, false, false, 0}, S(80), BUILD) == TimeEvt::None && g.trusted);   // only 50 s since failure restarted

  // T2: SNTP vs RTC deltas
  TimeTrust d{};
  tt_rtc(d, good(), S(1), BUILD);
  CHECK(tt_sntp(d, NOW + 5, NOW) == TimeEvt::None);                // within 5 s: leave RTC
  CHECK(tt_sntp(d, NOW + 6, NOW) == TimeEvt::Corrected);
  CHECK(tt_sntp(d, NOW - 6, NOW) == TimeEvt::Corrected);           // either direction
  CHECK(tt_sntp(d, NOW + 600, NOW) == TimeEvt::Corrected);
  CHECK(tt_sntp(d, NOW + 601, NOW) == TimeEvt::DriftLarge);
  CHECK(d.trusted);

  // T3: a forged SNTP reply must not move a trusted clock; an unset clock takes any sane time
  CHECK(tt_sntp_ok(true, NOW + 600, NOW, BUILD) && !tt_sntp_ok(true, NOW + 601, NOW, BUILD) && !tt_sntp_ok(true, NOW - 601, NOW, BUILD));
  CHECK(tt_sntp_ok(false, NOW, 0, BUILD) && !tt_sntp_ok(false, BUILD - 1, 0, BUILD) && !tt_sntp_ok(false, 4102444800LL, 0, BUILD));
  return DONE();
}

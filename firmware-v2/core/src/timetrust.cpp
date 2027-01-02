#include "tankctl/timetrust.h"
namespace tankctl {
static const int64_t kYear2025 = 1735689600, kYear2100 = 4102444800;

TimeEvt tt_rtc(TimeTrust& t, const RtcReading& r, uint64_t now, int64_t build_utc_s) {
  if (!r.read_ok) {
    if (!t.failing) { t.failing = true; t.fail_since_ms = now; }
    if (t.trusted && now - t.fail_since_ms >= 60000) { t.trusted = false; return TimeEvt::Untrusted; }
    return TimeEvt::None;
  }
  t.failing = false;
  const bool good = !r.lost_power && !r.osf && r.utc_s >= kYear2025 && r.utc_s < kYear2100 && r.utc_s >= build_utc_s;
  if (good == t.trusted) return TimeEvt::None;
  t.trusted = good;
  return good ? TimeEvt::Trusted : TimeEvt::Untrusted;
}

TimeEvt tt_sntp(TimeTrust& t, int64_t sntp_utc_s, int64_t rtc_utc_s) {
  const bool was = t.trusted;
  t.trusted = true; t.failing = false;
  if (!was) return TimeEvt::Trusted;                 // old RTC value is meaningless
  const int64_t d = sntp_utc_s > rtc_utc_s ? sntp_utc_s - rtc_utc_s : rtc_utc_s - sntp_utc_s;
  return d > 600 ? TimeEvt::DriftLarge : d > 5 ? TimeEvt::Corrected : TimeEvt::None;
}

bool tt_sntp_ok(bool trusted, int64_t sntp, int64_t own, int64_t build_utc_s) {
  if (sntp < build_utc_s || sntp >= kYear2100) return false;
  return !trusted || (sntp > own ? sntp - own : own - sntp) <= 600;
}

TimeEvt tt_manual(TimeTrust& t) {
  const bool was = t.trusted;
  t.trusted = true; t.failing = false;
  return was ? TimeEvt::None : TimeEvt::Trusted;
}
}

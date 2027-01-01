#pragma once
#include <cstdint>
namespace tankctl {
enum class TimeEvt : uint8_t { None, Trusted, Untrusted, Corrected, DriftLarge };
struct TimeTrust { bool trusted, failing; uint64_t fail_since_ms; };   // zero-init = untrusted (boot state)
struct RtcReading { bool read_ok, lost_power, osf; int64_t utc_s; };

// RTC evaluation, call each rtc poll. A good reading (no lost_power/OSF, 2025<=year<=2099, not before build time) => trusted.
// A bad reading => untrusted at once. Read failures are tolerated for 60 s, then untrusted.
TimeEvt tt_rtc(TimeTrust& t, const RtcReading& r, uint64_t mono_ms, int64_t build_utc_s);
// After a valid SNTP sync. Trusts the clock. If it was already trusted: |sntp-rtc| > 600 s => DriftLarge, > 5 s => Corrected, else None.
// If it was untrusted the old RTC value is meaningless: returns Trusted.
TimeEvt tt_sntp(TimeTrust& t, int64_t sntp_utc_s, int64_t rtc_utc_s);
// SNTP is unauthenticated. False = do not take it: outside build..2100, or more than 600 s from a clock already trusted.
bool tt_sntp_ok(bool trusted, int64_t sntp_utc_s, int64_t own_utc_s, int64_t build_utc_s);
TimeEvt tt_manual(TimeTrust& t);       // POST /time from an authenticated client
}

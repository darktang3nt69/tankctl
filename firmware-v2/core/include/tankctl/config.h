#pragma once
#include "tankctl/ceiling.h"
#include "tankctl/schedule.h"
namespace tankctl {
enum class SensorKind : uint8_t { Ds18b20, TdsAdc };
struct RelaySpec { char name[17]; Kind kind; uint8_t gpio; uint32_t ceiling_s /*0 = null*/; bool has_schedule; Schedule sched;
                  bool default_on = false, fail_safe_on = false, manual = false, manual_on = false; };
// The auto-off that really applies, 0 = none. A light the owner set to stay on (no timer, resting state on) is not cut at
// the hard limit; a shorter auto-off they chose still counts. Heaters and CO2 are always limited.
inline uint32_t relay_ceiling_s(const RelaySpec& r) {
  const bool stays_on = r.manual ? r.manual_on : !r.has_schedule && r.default_on;
  if (r.kind == Kind::Light && stays_on && (r.ceiling_s == 0 || r.ceiling_s >= hard_limit_s(r.kind))) return 0;
  return effective_ceiling_s(r.kind, r.ceiling_s);
}
struct SensorSpec { char id[17]; SensorKind kind; uint8_t gpio; char temp_from[17] /*"" = none*/; };
struct Config { uint8_t n_relays, n_sensors; RelaySpec relays[8]; SensorSpec sensors[4]; bool ack_generic_unbounded; };

// Cross-field rules JSON Schema cannot express (contract/fixtures *.semantic.*, 03 §10). Structural rules live in the schema.
enum class Err : uint8_t { DupRelayName, DupGpio, WindowEqual, CeilingRequired, CeilingExceedsHard, DupSensorId, TempFromMissing };
struct CfgErr { Err code; int8_t relay, sensor, window; };   // index of the offending (later) item; -1 = n/a
// Writes up to `max` errors, returns how many were written.
int validate(const Config& c, CfgErr* out, int max);
}

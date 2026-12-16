#pragma once
// Config document -> core Config + the wiring the core does not care about (contract/config.schema.json, 03 §10).
#include <stddef.h>
#include <stdint.h>
#include "tankctl/config.h"

namespace tc {

struct Pin { char name[17]; uint8_t gpio, active_high, nc, fail_safe_on, kind; uint32_t ceiling_s; };
struct PinTable { uint8_t n; Pin p[8]; };          // stored on its own in NVS so boot can drive fail-safe before JSON parsing

struct Feeder { uint8_t gpio /*0 = none fitted*/, angle, portions, start /*resting position, degrees*/; };

struct DeviceCfg {
  uint32_t rev;
  char id[33], tz[65];
  tankctl::Config core;
  PinTable pins;
  Feeder feeder;
  uint16_t min_on_s[8], min_off_s[8];
  float offset_c[4], k[4];
  float temp_min_c, temp_max_c;
};

struct FieldError { char pointer[48]; char code[24]; };
struct Errors { int n; FieldError e[8]; };

// True if valid. On false, `err` says why (JSON pointers like the hub's).
bool parse_config(const char* json, size_t len, DeviceCfg& out, Errors& err);

bool is_output_pin(int gpio);
// True if the applied config drives or reads `gpio`; a feeder test may use the feeder's own pin.
bool pin_in_use(const DeviceCfg& c, int gpio, bool for_feeder);

// --- relay output stage (02 §3) ---
inline bool pin_level(bool logical_on, const Pin& p) { return (logical_on != (bool)p.nc) ? p.active_high : !p.active_high; }
inline bool pin_logical(bool level, const Pin& p) { return (level == (bool)p.active_high) != (bool)p.nc; }

// Changing pin tables (03 §7). release[i]: old.p[i]'s GPIO is no longer a relay output -> drive fail-safe, then input.
// redrive[i]: now.p[i] is new wiring -> drive its fail-safe level before the next tick. Unchanged wiring is left alone.
inline void plan_pins(const PinTable& old, const PinTable& now, bool release[8], bool redrive[8]) {
  for (int i = 0; i < 8; i++) { release[i] = i < old.n; redrive[i] = i < now.n; }
  for (int i = 0; i < old.n; i++)
    for (int j = 0; j < now.n; j++) {
      const Pin &a = old.p[i], &b = now.p[j];
      if (a.gpio != b.gpio) continue;
      release[i] = false;
      if (a.active_high == b.active_high && a.nc == b.nc) redrive[j] = false;
    }
}

}

#include "tankctl/ceiling.h"
namespace tankctl {
uint32_t hard_limit_s(Kind k) {
  switch (k) {
    case Kind::Light:   return 16 * 3600;
    case Kind::Co2:     return 8 * 3600;
    case Kind::Heater:  return 6 * 3600;
    case Kind::Generic: return 24 * 3600;
    case Kind::Pump:    return 0;
  }
  return 0;
}

uint32_t effective_ceiling_s(Kind k, uint32_t cfg) {
  if (cfg == kNoCeiling) return 0;
  const uint32_t hard = hard_limit_s(k);
  if (cfg == 0) return hard;
  return (hard && hard < cfg) ? hard : cfg;
}

bool ceiling_update(CeilingState& s, bool on, uint64_t now, uint32_t eff_s) {
  if (s.latched) return false;
  if (on) {
    s.off_pending = false;
    if (!s.counting) { s.counting = true; s.on_since_ms = now; }
    if (eff_s && now - s.on_since_ms >= (uint64_t)eff_s * 1000) { s.latched = true; s.counting = false; return true; }
  } else if (s.counting) {
    if (!s.off_pending) { s.off_pending = true; s.off_since_ms = now; }
    else if (now - s.off_since_ms >= 5000) { s.counting = s.off_pending = false; }
  }
  return false;
}

void ceiling_rearm(CeilingState& s) { s = CeilingState{}; }
}

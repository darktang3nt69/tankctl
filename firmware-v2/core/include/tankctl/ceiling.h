#pragma once
#include <cstdint>
namespace tankctl {
enum class Kind : uint8_t { Light, Pump, Co2, Heater, Generic };
// Compiled hard limit per kind (03 §8): light 16h, co2 8h, heater 6h, generic 24h, pump none (0).
uint32_t hard_limit_s(Kind k);
constexpr uint32_t kNoCeiling = 0xFFFFFFFF;   // never cut (an always-on light), even by the hard limit
// min(config, hard limit). cfg_ceiling_s 0 = null. Result 0 = unbounded (pump only).
uint32_t effective_ceiling_s(Kind k, uint32_t cfg_ceiling_s);

struct CeilingState { bool counting, off_pending, latched; uint64_t on_since_ms, off_since_ms; };
// Feed the OBSERVED logical state each tick. Returns true exactly once, on the tick the ceiling trips (state then latched).
// Counter resets only after the relay stayed off >= 5 s, so toggling cannot extend a run.
bool ceiling_update(CeilingState& s, bool on, uint64_t mono_ms, uint32_t eff_ceiling_s);
void ceiling_rearm(CeilingState& s);   // next schedule on-edge, API rearm, or new human override
}

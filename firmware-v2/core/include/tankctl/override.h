#pragma once
#include <cstdint>
namespace tankctl {
struct Override { bool active, on; uint32_t id; uint64_t until_ms; };   // zero-init = none; RAM only, a reboot clears it
enum class OvRes : uint8_t { Started, Replaced, Same, BadTtl, Latched, NoRelay };   // Latched/NoRelay: returned by Core::set_override
enum class OvEnd : uint8_t { None, Expired };
// ttl_s must be 1..86400. A non-zero id equal to the active override's id is an idempotent retry: no change, TTL not extended.
OvRes ov_set(Override& o, bool on, uint32_t ttl_s, uint32_t id, uint64_t mono_ms);
OvEnd ov_tick(Override& o, uint64_t mono_ms);   // Expired exactly once, at/after until_ms
bool ov_cancel(Override& o);                    // true if one was active
}

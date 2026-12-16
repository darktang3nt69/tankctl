#pragma once
#include <cstdint>
namespace tankctl {
struct Window { uint16_t on_min, off_min; uint8_t days; };   // minutes since local midnight; days bit0=Mon..bit6=Sun = day the window STARTS
struct Schedule { Window w[4]; uint8_t n; };
// sod_s: seconds since local midnight; dow: 0=Mon..6=Sun. Windows OR together. on==off is never active (rejected by validation).
bool schedule_active(const Schedule& s, int32_t sod_s, uint8_t dow);
}

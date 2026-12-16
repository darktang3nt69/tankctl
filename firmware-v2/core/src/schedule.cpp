#include "tankctl/schedule.h"
namespace tankctl {
bool schedule_active(const Schedule& s, int32_t sod_s, uint8_t dow) {
  const uint8_t prev = (dow + 6) % 7;
  for (uint8_t i = 0; i < s.n; i++) {
    const Window& w = s.w[i];
    const int32_t on = w.on_min * 60, off = w.off_min * 60;
    if (on < off) { if ((w.days >> dow & 1) && sod_s >= on && sod_s < off) return true; }
    else if (on > off) {                                   // overnight: head on its start day, tail on the next
      if ((w.days >> dow & 1) && sod_s >= on) return true;
      if ((w.days >> prev & 1) && sod_s < off) return true;
    }                                                      // on == off: never active
  }
  return false;
}
}

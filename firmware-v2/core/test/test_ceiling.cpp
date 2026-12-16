#include "test.h"
#include "tankctl/ceiling.h"
using namespace tankctl;
#define S(x) ((uint64_t)(x) * 1000)

int main() {
  // C3: hard limits clamp config; null (0) falls back to the hard limit; pump may be unbounded
  CHECK(effective_ceiling_s(Kind::Light, 0) == 57600);
  CHECK(effective_ceiling_s(Kind::Light, kNoCeiling) == 0);      // the pin table's way of saying "this one stays on"
  CHECK(effective_ceiling_s(Kind::Light, 90000) == 57600);
  CHECK(effective_ceiling_s(Kind::Light, 3600) == 3600);
  CHECK(effective_ceiling_s(Kind::Co2, 0) == 28800);
  CHECK(effective_ceiling_s(Kind::Co2, 43200) == 28800);
  CHECK(effective_ceiling_s(Kind::Heater, 30000) == 21600);
  CHECK(effective_ceiling_s(Kind::Generic, 0) == 86400);
  CHECK(effective_ceiling_s(Kind::Pump, 0) == 0);
  CHECK(effective_ceiling_s(Kind::Pump, 5000) == 5000);

  // C1: continuous on trips exactly at the ceiling, once, and stays latched
  CeilingState c{};
  CHECK(!ceiling_update(c, true, S(100), 600));                 // first on at t=100 s
  CHECK(!ceiling_update(c, true, S(100) + 599999, 600));        // 1 ms before
  CHECK(ceiling_update(c, true, S(700), 600));                  // trips
  CHECK(c.latched);
  CHECK(!ceiling_update(c, true, S(701), 600));                 // reported once only
  CHECK(!ceiling_update(c, false, S(900), 600) && c.latched);   // going off does not clear latch
  CHECK(!ceiling_update(c, true, S(2000), 600) && c.latched);

  // C4: rearm clears latch and restarts the count
  ceiling_rearm(c);
  CHECK(!c.latched && !c.counting);
  CHECK(!ceiling_update(c, true, S(3000), 600));
  CHECK(!ceiling_update(c, true, S(3599), 600));
  CHECK(ceiling_update(c, true, S(3600), 600));

  // C2: off >= 5 s resets the counter; off < 5 s does not
  CeilingState r{};
  ceiling_update(r, true, S(0), 600);
  ceiling_update(r, true, S(500), 600);
  ceiling_update(r, false, S(510), 600);                        // off at 510
  ceiling_update(r, false, S(515), 600);                        // 5 s off -> reset
  CHECK(!r.counting);
  ceiling_update(r, true, S(516), 600);                         // new run starts at 516
  CHECK(!ceiling_update(r, true, S(1115), 600));                // original deadline (600) long gone, no trip
  CHECK(ceiling_update(r, true, S(1116), 600));                 // 516 + 600

  CeilingState q{};
  ceiling_update(q, true, S(0), 600);
  ceiling_update(q, false, S(590), 600);
  ceiling_update(q, false, S(594), 600);                        // only 4 s off
  CHECK(q.counting);
  ceiling_update(q, true, S(595), 600);                         // back on: counter NOT reset
  CHECK(ceiling_update(q, true, S(600), 600));                  // trips on the original schedule

  // unbounded (pump): never trips
  CeilingState p{};
  ceiling_update(p, true, S(0), 0);
  CHECK(!ceiling_update(p, true, S(10000000), 0) && !p.latched);
  return DONE();
}

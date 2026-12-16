#include "test.h"
#include "tankctl/schedule.h"
using namespace tankctl;
enum { MON, TUE, WED, THU, FRI, SAT, SUN };
static int T(int h, int m, int s = 0) { return h * 3600 + m * 60 + s; }
static const uint8_t ALL = 127;

int main() {
  Schedule day{{{14 * 60, 20 * 60, ALL}}, 1};                       // 14:00-20:00 daily
  CHECK(!schedule_active(day, T(13, 59, 59), WED));
  CHECK(schedule_active(day, T(14, 0), WED));                       // on edge inclusive
  CHECK(schedule_active(day, T(19, 59, 59), WED));
  CHECK(!schedule_active(day, T(20, 0), WED));                      // off edge exclusive

  Schedule night{{{22 * 60, 6 * 60, 1}}, 1};                        // 22:00-06:00, starts Mondays only
  CHECK(!schedule_active(night, T(21, 59), MON));
  CHECK(schedule_active(night, T(23, 0), MON));
  CHECK(schedule_active(night, T(3, 0), TUE));                      // tail belongs to Monday's window
  CHECK(!schedule_active(night, T(6, 0), TUE));
  CHECK(!schedule_active(night, T(3, 0), MON));                     // Sunday had no window
  CHECK(!schedule_active(night, T(23, 0), TUE));
  CHECK(schedule_active(night, T(3, 0), MON) == false);
  Schedule sun_night{{{22 * 60, 6 * 60, 1 << SUN}}, 1};
  CHECK(schedule_active(sun_night, T(3, 0), MON));                  // Sunday->Monday wraps the week

  Schedule days{{{8 * 60, 9 * 60, (1 << MON) | (1 << FRI)}}, 1};    // day mask
  CHECK(schedule_active(days, T(8, 30), MON));
  CHECK(!schedule_active(days, T(8, 30), TUE));
  CHECK(schedule_active(days, T(8, 30), FRI));

  Schedule two{{{7 * 60, 9 * 60, ALL}, {18 * 60, 22 * 60, ALL}}, 2};  // windows OR
  CHECK(schedule_active(two, T(8, 0), SAT));
  CHECK(!schedule_active(two, T(12, 0), SAT));
  CHECK(schedule_active(two, T(19, 0), SAT));
  Schedule overlap{{{8 * 60, 12 * 60, ALL}, {10 * 60, 14 * 60, ALL}}, 2};
  CHECK(schedule_active(overlap, T(13, 0), SAT));                   // union, not intersection

  Schedule edge{{{23 * 60 + 59, 0, ALL}}, 1};                       // 23:59 -> 00:00 (overnight, 1 min)
  CHECK(schedule_active(edge, T(23, 59, 30), WED));
  CHECK(!schedule_active(edge, T(0, 0), THU));
  CHECK(!schedule_active(edge, T(23, 58, 59), WED));

  Schedule degenerate{{{10 * 60, 10 * 60, ALL}}, 1};                // on==off: never
  CHECK(!schedule_active(degenerate, T(10, 0), WED));
  CHECK(!schedule_active(degenerate, T(15, 0), WED));
  Schedule none{{}, 0};
  CHECK(!schedule_active(none, T(12, 0), WED));
  return DONE();
}

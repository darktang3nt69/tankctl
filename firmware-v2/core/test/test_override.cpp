#include "test.h"
#include "tankctl/arbitration.h"
#include "tankctl/override.h"
using namespace tankctl;
#define S(x) ((uint64_t)(x) * 1000)

int main() {
  Override o{};
  CHECK(ov_set(o, true, 900, 7, S(100)) == OvRes::Started);
  CHECK(o.active && o.on && o.until_ms == S(1000));

  // expiry is exact and reported once
  CHECK(ov_tick(o, S(1000) - 1) == OvEnd::None && o.active);
  CHECK(ov_tick(o, S(1000)) == OvEnd::Expired && !o.active);
  CHECK(ov_tick(o, S(1001)) == OvEnd::None);

  // replace: new state and TTL win
  ov_set(o, true, 900, 1, S(0));
  CHECK(ov_set(o, false, 60, 2, S(10)) == OvRes::Replaced);
  CHECK(!o.on && o.until_ms == S(70) && o.id == 2);

  // idempotent retry: same non-zero id changes nothing, TTL not extended
  CHECK(ov_set(o, false, 60, 2, S(30)) == OvRes::Same);
  CHECK(o.until_ms == S(70));
  CHECK(ov_set(o, true, 60, 2, S(30)) == OvRes::Same && !o.on);   // even if the retry body differs
  // id 0 is "no key": never dedupes
  ov_set(o, true, 60, 0, S(0));
  CHECK(ov_set(o, true, 60, 0, S(5)) == OvRes::Replaced && o.until_ms == S(65));
  // same id after it ended is a new override
  ov_set(o, true, 10, 9, S(0)); ov_tick(o, S(10));
  CHECK(ov_set(o, true, 10, 9, S(11)) == OvRes::Started);

  // TTL bounds, state unchanged on rejection
  Override b{};
  CHECK(ov_set(b, true, 0, 1, 0) == OvRes::BadTtl && !b.active);
  CHECK(ov_set(b, true, 86401, 1, 0) == OvRes::BadTtl && !b.active);
  CHECK(ov_set(b, true, 1, 1, 0) == OvRes::Started);
  CHECK(ov_set(b, true, 86400, 2, 0) == OvRes::Replaced && b.until_ms == S(86400));
  CHECK(ov_set(b, false, 0, 3, 0) == OvRes::BadTtl && b.on && b.id == 2);

  // cancel
  CHECK(ov_cancel(b) && !b.active);
  CHECK(!ov_cancel(b));

  // integration: active override beats an off schedule, and ends cleanly after expiry
  RelayCfg c{false, false, false, false, true, {{{840, 1200, 127}}, 1}};          // 14:00-20:00 daily
  Override m{}; ov_set(m, true, 60, 1, S(0));
  RelayCtx x{false, true, m.active, m.on, true, 9 * 3600, 2};                      // 09:00, schedule says off
  CHECK(arbitrate(c, x).on && arbitrate(c, x).reason == Reason::Override);
  ov_tick(m, S(60)); x.override_active = m.active;
  CHECK(!arbitrate(c, x).on && arbitrate(c, x).reason == Reason::Schedule);
  return DONE();
}

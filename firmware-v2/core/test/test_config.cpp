#include "test.h"
#include "tankctl/config.h"
#include <cstring>
using namespace tankctl;

static Config good() {   // light + pump + water_temp + tds, no schedule on pump
  Config c{};
  c.n_relays = 2; c.n_sensors = 2;
  c.relays[0] = {"light", Kind::Light, 26, 23400, true, {{{840, 1200, 127}}, 1}};
  c.relays[1] = {"pump", Kind::Pump, 27, 0, false, {}};
  c.sensors[0] = {"water_temp", SensorKind::Ds18b20, 23, ""};
  c.sensors[1] = {"tds", SensorKind::TdsAdc, 34, "water_temp"};
  return c;
}
// Validate and require exactly one error with the given code and indices.
static void one(const Config& c, Err code, int r, int s, int w, int line) {
  CfgErr e[8]; int n = validate(c, e, 8); ++g_n;
  if (n != 1 || e[0].code != code || e[0].relay != r || e[0].sensor != s || e[0].window != w) {
    ++g_fail; std::printf("FAIL line %d: %d errors", line, n);
    if (n) std::printf(", first code=%d relay=%d sensor=%d window=%d", (int)e[0].code, e[0].relay, e[0].sensor, e[0].window);
    std::printf(" (want code=%d relay=%d sensor=%d window=%d)\n", (int)code, r, s, w);
  }
}
#define ONE(c, code, r, s, w) one(c, code, r, s, w, __LINE__)

int main() {
  CfgErr e[8];
  CHECK(validate(good(), e, 8) == 0);

  Config c = good();                                   // fixture: semantic.dup_gpio
  c.relays[1].gpio = 26;                               ONE(c, Err::DupGpio, 1, -1, -1);
  c = good(); c.sensors[1] = {"tds", SensorKind::TdsAdc, 32, "water_temp"}; c.relays[1].gpio = 32;
  ONE(c, Err::DupGpio, -1, 1, -1);                     // fixture: semantic.sensor_relay_pin_clash (sensor is the later item)
  c = good(); c.sensors[1].gpio = 23;                  ONE(c, Err::DupGpio, -1, 1, -1);   // sensor-sensor

  c = good(); strcpy(c.relays[1].name, "light");       ONE(c, Err::DupRelayName, 1, -1, -1);
  c = good(); strcpy(c.sensors[1].id, "water_temp");   // dup id also leaves temp_from pointing at an existing sensor
  ONE(c, Err::DupSensorId, -1, 1, -1);

  c = good(); c.relays[0].sched.w[0] = {600, 600, 127};   ONE(c, Err::WindowEqual, 0, -1, 0);   // fixture: semantic.window_equal
  c = good(); c.relays[0].sched.n = 2; c.relays[0].sched.w[1] = {0, 0, 1};  ONE(c, Err::WindowEqual, 0, -1, 1);

  c = good(); c.relays[0].ceiling_s = 0;               ONE(c, Err::CeilingRequired, 0, -1, -1);   // light: null not allowed
  c = good(); c.relays[0].kind = Kind::Co2; c.relays[0].ceiling_s = 0;  ONE(c, Err::CeilingRequired, 0, -1, -1);
  c = good(); c.relays[0].kind = Kind::Heater; c.relays[0].ceiling_s = 0; ONE(c, Err::CeilingRequired, 0, -1, -1);
  c = good(); c.relays[1].kind = Kind::Generic;        ONE(c, Err::CeilingRequired, 1, -1, -1);   // generic null needs ack
  c.ack_generic_unbounded = true;                      CHECK(validate(c, e, 8) == 0);
  CHECK(validate(good(), e, 8) == 0);                  // pump null is fine (good())

  c = good(); c.relays[0].ceiling_s = 57601;           ONE(c, Err::CeilingExceedsHard, 0, -1, -1);
  c = good(); c.relays[0].kind = Kind::Co2; c.relays[0].ceiling_s = 28801;  ONE(c, Err::CeilingExceedsHard, 0, -1, -1);
  c = good(); c.relays[0].kind = Kind::Co2; c.relays[0].ceiling_s = 28800;  CHECK(validate(c, e, 8) == 0);   // boundary ok
  c = good(); c.relays[1].ceiling_s = 999999;          CHECK(validate(c, e, 8) == 0);   // pump has no hard limit

  c = good(); strcpy(c.sensors[1].temp_from, "nope");  ONE(c, Err::TempFromMissing, -1, 1, -1);
  c = good(); strcpy(c.sensors[1].temp_from, "tds");   ONE(c, Err::TempFromMissing, -1, 1, -1);   // must reference a ds18b20

  c = good();                                          // several problems reported together, capped by max
  c.relays[0].ceiling_s = 0; c.relays[1].gpio = 26; c.relays[0].sched.w[0] = {1, 1, 127};
  CHECK(validate(c, e, 8) == 3);
  CHECK(validate(c, e, 2) == 2);
  return DONE();
}

// Host tests for the platform-free parts of the firmware. Run: pwsh run_tests.ps1
// `test_logic canon <file>` prints the canonical form (test_parity.py compares it with the hub's).
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>
#include "test.h"
#include "logic/canon.h"
#include "logic/config_json.h"
#include "logic/util.h"

static std::string slurp(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) { std::printf("cannot read %s\n", path.c_str()); std::exit(2); }
  std::stringstream s;
  s << f.rdbuf();
  return s.str();
}

static tc::DeviceCfg cfg;
static tc::Errors err;
static bool parse(const std::string& s) { return tc::parse_config(s.data(), s.size(), cfg, err); }
static std::string fixture(const char* name) { return slurp(std::string("../../contract/fixtures/") + name); }
static void rejects(const char* name, const char* pointer) {
  const bool ok = parse(fixture(name));
  ++g_n;
  if (ok || !err.n || std::string(err.e[0].pointer).find(pointer) != 0) {
    ++g_fail;
    std::printf("FAIL %s: ok=%d errors=%d first=%s\n", name, ok, err.n, err.n ? err.e[0].pointer : "");
  }
}

int main(int argc, char** argv) {
  if (argc == 3 && std::string(argv[1]) == "canon") {
    const std::string s = slurp(argv[2]);
    const std::string c = tc::canonical(s.data(), s.size(), "rev");
    std::fwrite(c.data(), 1, c.size(), stdout);
    return c.empty();
  }

  // ---- every contract fixture gets the same verdict as the hub ----
  for (const char* n : {"config.valid.minimal.json", "config.valid.full.json", "config.edge.overnight.json"}) {
    const bool ok = parse(fixture(n));
    CHECK(ok);
    if (!ok) std::printf("  %s: %s %s\n", n, err.e[0].pointer, err.e[0].code);
  }
  rejects("config.invalid.unsafe_pin.json", "/relays/0/gpio");
  rejects("config.invalid.ceiling_null_light.json", "/relays/0/ceiling_s");
  rejects("config.invalid.ceiling_over_hard.json", "/relays/0/ceiling_s");
  rejects("config.invalid.ceiling_co2_over_hard.json", "/relays/0/ceiling_s");
  rejects("config.invalid.manual_no_state.json", "/relays/0/manual_state");
  rejects("config.invalid.bad_time.json", "/relays/0/schedule");
  rejects("config.invalid.missing_fail_safe.json", "/relays/0/fail_safe");
  rejects("config.invalid.extra_field.json", "/");
  rejects("config.invalid.bad_name.json", "/relays/0/name");
  rejects("config.semantic.dup_gpio.json", "/relays/1/gpio");
  rejects("config.semantic.window_equal.json", "/relays/0/schedule/windows/0");
  rejects("config.semantic.sensor_relay_pin_clash.json", "/sensors/");
  CHECK(!parse("not json"));
  CHECK(!parse("[]"));

  // ---- what the shell takes from a config ----
  CHECK(parse(fixture("config.valid.full.json")));
  CHECK(cfg.rev == 12 && std::string(cfg.id) == "tank1" && std::string(cfg.tz) == "IST-5:30");
  CHECK(cfg.core.n_relays == 4 && cfg.pins.n == 4 && cfg.core.n_sensors == 2);
  CHECK(cfg.pins.p[1].gpio == 27 && cfg.pins.p[1].nc && cfg.pins.p[1].fail_safe_on);
  CHECK(cfg.core.relays[0].sched.w[0].on_min == 14 * 60 && cfg.core.relays[0].sched.w[0].off_min == 20 * 60);

  // ---- feeder and unfitted sensors ----
  CHECK(cfg.feeder.gpio == 0);
  auto doc = [](const char* sensors, const char* extra) {
    return std::string("{\"schema\":1,\"rev\":1,\"device\":{\"id\":\"t\",\"tz\":\"UTC0\"},\"relays\":[{\"name\":\"pump\",\"kind\":\"pump\",\"gpio\":27,")
        + "\"coil_active\":\"LOW\",\"contact\":\"NC\",\"default_state\":\"on\",\"fail_safe\":\"on\",\"ceiling_s\":null,\"mode\":\"auto\",\"schedule\":null}],"
        + "\"sensors\":[" + sensors + "]" + extra + "}";
  };
  CHECK(parse(doc("", "")) && cfg.core.n_sensors == 0);
  CHECK(parse(doc("", ",\"feeder\":{\"gpio\":25,\"angle\":90,\"portions\":2}")));
  CHECK(cfg.feeder.gpio == 25 && cfg.feeder.angle == 90 && cfg.feeder.portions == 2);
  for (const char* bad : {"{\"gpio\":27,\"angle\":90,\"portions\":1}", "{\"gpio\":6,\"angle\":90,\"portions\":1}",
                          "{\"gpio\":25,\"angle\":0,\"portions\":1}", "{\"gpio\":25,\"angle\":181,\"portions\":1}",
                          "{\"gpio\":25,\"angle\":90,\"portions\":6}", "{\"gpio\":25,\"angle\":90}",
                          "{\"gpio\":25,\"angle\":90,\"portions\":1,\"x\":1}", "null"})
    CHECK(!parse(doc("", (std::string(",\"feeder\":") + bad).c_str())));
  CHECK(!parse(doc("{\"id\":\"tds\",\"kind\":\"tds_adc\",\"gpio\":32}", ",\"feeder\":{\"gpio\":32,\"angle\":90,\"portions\":1}")));
  CHECK(tc::history_line("T", 2540, 182, 0) == "{\"t\":\"T\",\"water_temp\":25.40,\"tds\":182,\"flags\":0}");
  CHECK(tc::history_line("T", 0, 182, 0x10) == "{\"t\":\"T\",\"tds\":182,\"flags\":0}");
  CHECK(tc::history_line("T", 0, 0, 0x21) == "{\"t\":\"T\",\"water_temp\":null,\"flags\":1}");
  CHECK(tc::feed_allowed(5, 0) && !tc::feed_allowed(10999, 1000) && tc::feed_allowed(11000, 1000));

  // ---- wiring (02 §3) ----
  const tc::Pin no_low{"a", 26, 0, 0, 0, 0, 0}, nc_low{"b", 27, 0, 1, 1, 1, 0};
  CHECK(tc::pin_level(true, no_low) == false);    // NO, active low: energise with LOW
  CHECK(tc::pin_level(false, no_low) == true);
  CHECK(tc::pin_level(true, nc_low) == true);     // NC load runs with the coil released
  CHECK(tc::pin_level(false, nc_low) == false);
  for (const tc::Pin& p : {no_low, nc_low})
    for (bool on : {false, true}) CHECK(tc::pin_logical(tc::pin_level(on, p), p) == on);

  // ---- changing pins: unused ones are released, unchanged ones are not touched ----
  bool release[8], redrive[8];
  tc::PinTable a{2, {{"light", 26, 0, 0, 0, 0, 0}, {"pump", 27, 0, 1, 1, 1, 0}}};
  tc::PinTable b{2, {{"light", 25, 0, 0, 0, 0, 0}, {"pump", 27, 0, 1, 1, 1, 0}}};
  tc::plan_pins(a, b, release, redrive);
  CHECK(release[0] && !release[1] && redrive[0] && !redrive[1]);
  b = {1, {{"light", 27, 0, 0, 0, 0, 0}}};        // light takes the pump's pin, both old uses change
  tc::plan_pins(a, b, release, redrive);
  CHECK(release[0] && !release[1] && redrive[0]);

  // ---- versions, decoding ----
  CHECK(tc::newer("3.0.10", "3.0.2"));
  CHECK(!tc::newer("3.0.2", "3.0.10"));
  CHECK(!tc::newer("3.0.0", "3.0.0"));
  CHECK(tc::newer("3.1.0", "3.0.9"));
  CHECK(!tc::newer("junk", "3.0.0"));
  uint8_t h[2];
  CHECK(tc::hex_decode("0aFf", h, 2) && h[0] == 10 && h[1] == 255);
  CHECK(!tc::hex_decode("0g00", h, 2));
  CHECK(!tc::hex_decode("00", h, 2));
  CHECK(tc::form_value("ssid=My+Net%21&pass=a%26b", "ssid") == "My Net!");
  CHECK(tc::form_value("ssid=My+Net%21&pass=a%26b", "pass") == "a&b");
  CHECK(tc::form_value("xpass=1", "pass") == "");
  CHECK(tc::form_value("a=%2", "a") == "%2");
  CHECK(tc::html_escape("<a'\"&") == "&lt;a&#39;&quot;&amp;");

  // ---- joining the hub ----
  CHECK(!tc::join_next(false, 200, "pending").accepted && tc::join_next(false, 200, "pending").delay_s == 30);
  CHECK(tc::join_next(false, 200, "accepted").accepted && tc::join_next(false, 200, "accepted").delay_s == 0);
  CHECK(tc::join_next(false, 200, "rejected").delay_s == 3600);
  CHECK(tc::join_next(false, 429, "").delay_s == 120);
  CHECK(tc::join_next(true, 200, "").delay_s == 300);
  CHECK(!tc::join_next(true, 401, "").accepted);
  CHECK(tc::join_next(true, -1, "").accepted && tc::join_next(true, -1, "").delay_s == 30);

  // ---- a failed clock read is retried well inside the core's 60 s grace ----
  CHECK(tc::rtc_poll_every_s(true, true) == 60);
  CHECK(tc::rtc_poll_every_s(false, false) == 60);         // no clock module fitted: do not hammer the bus
  CHECK(tc::rtc_poll_every_s(false, true) * 3 < 60);

  // ---- anti-chatter and minimum on/off times ----
  CHECK(tc::next_output(true, false, false, 0, 0, 0, 0));          // first output: free
  CHECK(!tc::next_output(true, false, true, 1999, 0, 0, 0));        // 2 s between switches
  CHECK(tc::next_output(true, false, true, 2000, 0, 0, 0));
  CHECK(tc::next_output(false, true, true, 59000, 60, 0, 0));       // held on for min_on_s
  CHECK(!tc::next_output(false, true, true, 60000, 60, 0, 0));
  CHECK(!tc::next_output(true, false, true, 299000, 0, 300, 0));    // held off for min_off_s
  CHECK(tc::next_output(true, false, true, 300000, 0, 300, 0));
  CHECK(!tc::next_output(false, true, true, 0, 3600, 0, 1));        // cutoff and fail-safe are never delayed

  {   // min_on_s / min_off_s reach the device
    std::string s = fixture("config.valid.full.json");
    CHECK(parse(s));
    const size_t at = s.find("\"ceiling_s\"");             // inside the first relay
    CHECK(at != std::string::npos);
    s.insert(at, "\"min_on_s\": 90, \"min_off_s\": 30, ");
    CHECK(parse(s));
    CHECK(cfg.min_on_s[0] == 90 && cfg.min_off_s[0] == 30 && cfg.min_on_s[1] == 0);
  }

  // ---- events recorded before the clock was set are dated afterwards from the uptime ----
  CHECK(tc::event_time(4, 2000000000, 30000, 1700000000) == 1999999970);
  CHECK(tc::event_time(1999999000, 2000000000, 30000, 1700000000) == 1999999000);     // already good
  CHECK(tc::event_time(4, 34, 30000, 1700000000) == 4);                              // still no clock

  {   // feeder start position, and which pins a test may drive
    std::string s = fixture("config.valid.starter.json");
    const size_t at = s.find("\"sensors\"");
    s.insert(at, "\"feeder\": {\"gpio\": 25, \"start\": 20, \"angle\": 90, \"portions\": 2}, ");
    CHECK(parse(s));
    CHECK(cfg.feeder.start == 20 && cfg.feeder.angle == 90);
    CHECK(tc::pin_in_use(cfg, 26, false) && tc::pin_in_use(cfg, 25, false) && !tc::pin_in_use(cfg, 14, false));
    CHECK(!tc::pin_in_use(cfg, 25, true) && tc::pin_in_use(cfg, 26, true));        // the feeder's own pin may be tried as a feeder
    s.replace(s.find("\"start\": 20"), 11, "\"start\": 99");
    CHECK(!parse(s));                                                             // 99 + 90 is past the end of the servo
    CHECK(tc::is_output_pin(26) && !tc::is_output_pin(34));
    for (int p : {2, 4, 5, 12}) CHECK(tc::is_output_pin(p));
    for (int p : {0, 1, 3, 6, 7, 8, 9, 10, 11, 15}) CHECK(!tc::is_output_pin(p));   // button, USB serial, flash chip
  }

  // ---- canonical JSON ----
  auto canon = [](const std::string& s) { return tc::canonical(s.data(), s.size(), "rev"); };
  CHECK(canon("{ \"b\": 1.50, \"rev\": 3, \"a\": [0.0, {\"d\": null, \"c\": true}] }") == "{\"a\":[0.0,{\"c\":true,\"d\":null}],\"b\":1.50}");
  CHECK(canon("{\"a\":1") == "");
  CHECK(canon("{\"a\":1}x") == "");
  CHECK(canon(std::string(20, '[') + std::string(20, ']')) == "");


  // ---- self-restart after losing Wi-Fi ----
  CHECK(tc::wifi_restart_due(true, false, 600000, false));
  CHECK(!tc::wifi_restart_due(true, false, 599999, false));      // not yet ten minutes
  CHECK(!tc::wifi_restart_due(false, false, 3600000, false));    // never connected since boot: restarting would only loop
  CHECK(!tc::wifi_restart_due(true, true, 3600000, false));      // connected
  CHECK(!tc::wifi_restart_due(true, false, 3600000, true));      // something a restart would undo

  return DONE();
}

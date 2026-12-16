// Optional servo feeder (04 "Sensors that are not fitted, and the feeder"). The servo gets pulses only while
// feeding, so it rests unpowered and never moves on boot.
#include "app.h"
#include <driver/gpio.h>
#include "logic/util.h"

// Typical hobby-servo pulse range; adjust if your servo stops short of (or strains at) the ends.
static const uint32_t PULSE_0_US = 500, PULSE_180_US = 2400, STEP_MS = 600;

static std::atomic<bool> busy, abort_sweep;
static int rest_gpio;                    // pin held low for the feeder, 0 = none

static void pulse(int gpio, int angle) { ledcWrite(gpio, (PULSE_0_US + (PULSE_180_US - PULSE_0_US) * angle / 180) * 16384 / 20000); }
static void hold_low(int gpio) {
  gpio_set_level((gpio_num_t)gpio, 0);
  gpio_set_direction((gpio_num_t)gpio, GPIO_MODE_OUTPUT);
}

static bool wait_ms(uint32_t ms) {
  for (uint32_t t = 0; t < ms && !abort_sweep; t += 20) vTaskDelay(pdMS_TO_TICKS(20));
  return !abort_sweep;
}

// To the resting position, then `portions` swings to start + angle and back. No pulses before or after.
static bool run_servo(const tc::Feeder& f) {
  if (!ledcAttach(f.gpio, 50, 14)) return false;
  pulse(f.gpio, f.start);
  bool done = wait_ms(STEP_MS);
  for (int i = 0; done && i < f.portions; i++) {
    pulse(f.gpio, f.start + f.angle);
    done = wait_ms(STEP_MS);
    pulse(f.gpio, f.start);
    done = wait_ms(STEP_MS) && done;
  }
  ledcDetach(f.gpio);
  return done;
}

static tc::Feeder job;
static tc::Pin trial;                    // the relay being tried
static void sweep(void*) {
  const bool done = run_servo(job);
  hold_low(job.gpio);
  const tc::Feeder fed = job;
  busy = false;                          // before emit_event: a config change waits for this while we may wait for Lock
  if (done) {
    JsonDocument d;
    d["angle"] = fed.angle;
    d["portions"] = fed.portions;
    emit_event("fed", d);
  }
  vTaskDelete(nullptr);
}

static void servo_trial(void*) {
  run_servo(job);
  if (job.gpio == rest_gpio) hold_low(job.gpio); else gpio_set_direction((gpio_num_t)job.gpio, GPIO_MODE_INPUT);
  busy = false;
  vTaskDelete(nullptr);
}

// Off, on for 3 s, off, then let go: with the right wiring choices the load comes on exactly once.
static void relay_trial(void*) {
  const gpio_num_t g = (gpio_num_t)trial.gpio;
  gpio_set_level(g, tc::pin_level(false, trial));
  gpio_set_direction(g, GPIO_MODE_OUTPUT);
  if (wait_ms(1500)) {
    gpio_set_level(g, tc::pin_level(true, trial));
    if (wait_ms(3000)) { gpio_set_level(g, tc::pin_level(false, trial)); wait_ms(1500); }
  }
  gpio_set_level(g, tc::pin_level(false, trial));
  gpio_set_direction(g, GPIO_MODE_INPUT);
  busy = false;
  vTaskDelete(nullptr);
}

static int start(TaskFunction_t task) {
  busy = true;
  if (xTaskCreatePinnedToCore(task, "feeder", 4096, nullptr, 4, nullptr, 0) != pdPASS) { busy = false; return 503; }
  return 200;
}

int pin_try_relay(const tc::Pin& p) {    // only the httpd task calls these
  if (!tc::is_output_pin(p.gpio)) return 422;
  if (tc::pin_in_use(g_cfg, p.gpio, false)) return 409;
  if (busy) return 429;
  trial = p;
  return start(relay_trial);
}

int pin_try_servo(const tc::Feeder& f) {
  if (!tc::is_output_pin(f.gpio) || f.angle < 1 || f.start + f.angle > 180 || f.portions < 1 || f.portions > 5) return 422;
  if (tc::pin_in_use(g_cfg, f.gpio, true)) return 409;
  if (busy) return 429;
  job = f;
  return start(servo_trial);
}

void feeder_release(int next_gpio) {
  abort_sweep = true;
  while (busy) vTaskDelay(pdMS_TO_TICKS(10));
  abort_sweep = false;
  if (rest_gpio && rest_gpio != next_gpio) gpio_set_direction((gpio_num_t)rest_gpio, GPIO_MODE_INPUT);
  if (rest_gpio != next_gpio) rest_gpio = 0;
}

void feeder_rest(int gpio) {
  if (gpio) hold_low(gpio);
  rest_gpio = gpio;
}

int feeder_feed() {                      // only the httpd task calls this, and it also applies configs
  static uint64_t last;
  if (!g_cfg.rev || !g_cfg.feeder.gpio) return 404;
  const uint64_t now = mono_ms();
  if (busy || !tc::feed_allowed(now, last)) return 429;
  job = g_cfg.feeder;
  if (start(sweep) != 200) return 503;
  last = now;
  return 200;
}

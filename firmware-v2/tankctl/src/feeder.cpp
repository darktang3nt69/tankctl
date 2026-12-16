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
static bool wait_step() {
  for (uint32_t t = 0; t < STEP_MS && !abort_sweep; t += 20) vTaskDelay(pdMS_TO_TICKS(20));
  return !abort_sweep;
}
static void hold_low(int gpio) {
  gpio_set_level((gpio_num_t)gpio, 0);
  gpio_set_direction((gpio_num_t)gpio, GPIO_MODE_OUTPUT);
}

static tc::Feeder job;
static void sweep(void*) {
  bool done = false;
  if (ledcAttach(job.gpio, 50, 14)) {
    done = true;
    for (int i = 0; done && i < job.portions; i++) {
      pulse(job.gpio, job.angle);
      done = wait_step();
      pulse(job.gpio, 0);
      done = wait_step() && done;
    }
    ledcDetach(job.gpio);
    hold_low(job.gpio);
  }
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
  busy = true;
  if (xTaskCreatePinnedToCore(sweep, "feeder", 4096, nullptr, 4, nullptr, 0) != pdPASS) { busy = false; return 503; }
  last = now;
  return 200;
}

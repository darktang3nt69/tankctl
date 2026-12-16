// TankCtl v2 device firmware (docs/architecture-v2/03, 04). See README.md.
// Boot order matters (03 §13): relays are safe and scheduled before any networking exists.
#include <DallasTemperature.h>   // listed here so arduino-cli picks the libraries up
#include <OneWire.h>
#include <esp_random.h>
#include <esp_task_wdt.h>
#include "src/app.h"

void setup() {
  static tc::PinTable pins;
  if (store_load_pins(pins)) boot_pins(pins);          // 1. every known relay to fail-safe
  cutoff_start();                                      // 2. ceilings enforced from here on
  Serial.begin(115200);
  g_boot_id = esp_random() % 1000000000u + 1;
  g_boot_count = store_count_boot();
  io_start();                                          // 3. RTC, sensors
  {
    static tc::DeviceCfg c;
    std::string json, hash;
    const bool ok = store_load_config(c, json, hash);  // 4. A/B slots; none valid = minimal safe mode (rev 0)
    JsonDocument d;
    d["boot_count"] = g_boot_count;
    d["fw"] = TANKCTL_FW;
    emit_event("boot", d);
    if (ok) apply_config(c, json, hash);
    wifi_restart_boot();
  }
  control_start();                                     // 5. relays follow arbitration
  ota_boot();
  net_start();                                         // 6. WiFi / portal / API / hub, all optional for the above
}

void loop() { vTaskDelete(nullptr); }

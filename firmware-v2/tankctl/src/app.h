#pragma once
// Shared state of the ESP32 shell. g_mu guards the core, the applied config, rings and sensor values;
// it is only ever held for in-memory work, never across network, flash or sensor I/O.
// ponytail: one mutex instead of 03 §2's queue + snapshots; split it if control jitter shows up.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <atomic>
#include <string>
#include "logic/config_json.h"
#include "tankctl/core.h"

#if __has_include("build_info.h")
#include "build_info.h"
#endif
#ifndef TANKCTL_FW
#define TANKCTL_FW "3.0.0"
#endif
#ifndef TANKCTL_BUILD_UTC
#define TANKCTL_BUILD_UTC 1767225600LL   // 2026-01-01: an RTC earlier than this is not believed
#endif

struct Lock { Lock(); ~Lock(); };
inline uint64_t mono_ms() { return (uint64_t)(esp_timer_get_time() / 1000); }
std::string iso_utc(time_t t);

// ---- control.cpp ----
extern tankctl::Core g_core;
extern tc::DeviceCfg g_cfg;              // applied config; g_cfg.rev == 0: minimal safe mode (pins only)
extern std::string g_cfg_json, g_cfg_hash;
extern uint32_t g_boot_id, g_boot_count;
extern bool g_rtc_present;
extern std::atomic<uint32_t> g_control_ticks, g_cutoff_ticks;

struct OvMeta { char id[24], source[12]; uint32_t ttl_s; uint64_t until_ms; };
struct SensorValue { bool present, valid; float value; uint64_t at_ms; int raw_mv; };
extern SensorValue g_temp, g_tds;

void boot_pins(const tc::PinTable&);     // drive every known relay to fail-safe; call before anything else
void apply_config(const tc::DeviceCfg&, const std::string& json, const std::string& hash);
void control_start();
void cutoff_start();
void io_start();                         // sensors, RTC, history, heap watch
void tick_locked();                      // one core tick + outputs; caller holds Lock
void control_wake();
tankctl::OvRes override_set(int relay, bool on, uint32_t ttl_s, const char* id, const char* source, bool rearm);
bool override_cancel(int relay);
bool relay_rearm(int relay);
int relay_index(const char* name);       // -1 if unknown
bool relay_latched(int i);
void relay_json(int i, JsonObject out);  // state.relays[name]; caller holds Lock
void state_json(JsonObject out);         // GET /state; caller holds Lock
void info_json(JsonObject out);
void emit_event(const char* type, JsonDocument& data);
bool control_busy();                     // a manual switch or a tripped cutoff is in force: RAM only, a restart would undo it
void wifi_restart_boot();                // after a Wi-Fi self-restart: keep the clock, say what happened
std::string events_json(uint32_t boot_id, uint32_t since_seq, int max);
std::string history_json(int64_t since, int64_t until, int max);
void time_set_manual(int64_t utc);
void time_sntp_synced();                 // from the SNTP callback

// ---- store.cpp ----
struct NetCfg { String ssid, pass, hub, ca, id; };
NetCfg store_net();
bool store_net_save(const NetCfg&);
String store_token();                    // generated once; call after WiFi is on (true randomness)
void store_drop_token();                 // the next store_token() makes a new one
String store_ap_pin();
bool store_accepted();
void store_set_accepted(bool);
uint32_t store_count_boot();
bool store_load_pins(tc::PinTable&);
bool store_load_config(tc::DeviceCfg&, std::string& json, std::string& hash);
bool store_save_config(const tc::DeviceCfg&, const std::string& json);   // committed to flash, or false
std::string config_hash(const std::string& json);
void store_factory_reset();

// ---- net.cpp ----
extern String g_device_id, g_mac;
extern bool g_portal;                    // SoftAP + captive portal running
void net_start();

// ---- api.cpp ----
void api_start();
void ws_publish(const char* type, const std::string& data_json, bool droppable);
int ws_clients();
void ws_bye(const char* reason);
extern std::atomic<bool> g_authed_seen;  // some authenticated request arrived since boot (OTA self-test)

// ---- feeder.cpp ----  optional servo; no pulses except while feeding
void feeder_release(int next_gpio);      // stop a sweep; let go of the old pin if the feeder moves or goes
void feeder_rest(int gpio);              // hold the signal line low (0 = no feeder)
int pin_try_relay(const tc::Pin&);        // POST /test: 200, 409 pin in use, 422, 429, 503
int pin_try_servo(const tc::Feeder&);
int feeder_feed();                       // POST /feeder: 200, 404 (no feeder), 429 (within 10 s), 503

// ---- portal.cpp ----
void portal_start();
void portal_stop();
void portal_poll();
void portal_register(void* httpd);

// ---- ota.cpp ----
void ota_boot();                         // after config load: self-test a new image / report a rollback
void ota_poll();                         // once a second
int ota_request(JsonObjectConst body, bool force, std::string& error_code, std::string& message);   // HTTP status
void ota_status_json(JsonObject out);

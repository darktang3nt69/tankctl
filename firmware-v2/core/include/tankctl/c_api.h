#pragma once
// Plain-C ABI over tankctl::Core for the Python simulator / hub tests (ctypes). Layout mirrors sim/tankctl_core.py.
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#ifdef _WIN32
#define TC_API __declspec(dllexport)
#else
#define TC_API __attribute__((visibility("default")))
#endif
typedef struct tc_core tc_core;
typedef struct { uint16_t on_min, off_min; uint8_t days; } tc_window;
typedef struct { char name[17]; uint8_t kind, gpio; uint32_t ceiling_s; uint8_t n_windows, has_schedule; tc_window w[4];
                 uint8_t default_on, fail_safe_on, manual, manual_on; } tc_relay;
typedef struct { char id[17]; uint8_t kind, gpio; char temp_from[17]; } tc_sensor;
typedef struct { uint8_t n_relays, n_sensors; tc_relay relays[8]; tc_sensor sensors[4]; uint8_t ack_generic_unbounded; } tc_config;
typedef struct { uint8_t on, reason, latched, override_active; } tc_state;
typedef struct { uint8_t type; int8_t relay; uint8_t on, reason; } tc_event;
typedef struct { uint8_t code; int8_t relay, sensor, window; } tc_err;

TC_API tc_core* tc_new(void);
TC_API void tc_free(tc_core*);
TC_API int tc_apply_config(tc_core*, const tc_config*);
TC_API int tc_validate(const tc_config*, tc_err* out, int max);
TC_API void tc_tick(tc_core*, uint64_t mono_ms, uint8_t rtc_read_ok, uint8_t rtc_lost_power, uint8_t rtc_osf,
                    int64_t rtc_utc_s, int64_t build_utc_s, int32_t local_sod_s, uint8_t local_dow);
TC_API int tc_relay_state(const tc_core*, int relay, tc_state* out);
TC_API int tc_drain(tc_core*, tc_event* out, int max);
TC_API int tc_set_override(tc_core*, int relay, uint8_t on, uint32_t ttl_s, uint32_t id, uint8_t rearm, uint64_t mono_ms);
TC_API int tc_cancel_override(tc_core*, int relay);
TC_API int tc_rearm(tc_core*, int relay);
TC_API void tc_time_sntp(tc_core*, int64_t sntp_utc_s, int64_t rtc_utc_s);
TC_API void tc_time_manual(tc_core*);
TC_API int tc_time_trusted(const tc_core*);
TC_API int tc_n_relays(const tc_core*);
#ifdef __cplusplus
}
#endif

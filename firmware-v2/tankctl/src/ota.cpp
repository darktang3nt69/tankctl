// Firmware update (04 §12, 03 §15): ECDSA P-256 over the image's SHA-256, then a self-test before the image is kept.
#include "app.h"
#include <Preferences.h>
#include <WiFi.h>
#include <esp_crt_bundle.h>
#include <esp_http_client.h>
#include <esp_ota_ops.h>
#include <mbedtls/base64.h>
#include <mbedtls/ecdsa.h>
#include <mbedtls/sha256.h>
#include "logic/util.h"

#if __has_include("../ota_pubkey.h")
#include "../ota_pubkey.h"            // written by tools/sign.py keygen
#define HAVE_KEY 1
#else
static const uint8_t OTA_PUBKEY[65] = {0};
#define HAVE_KEY 0
#endif

static_assert(sizeof OTA_PUBKEY == 65, "ota_pubkey.h is from an older tools/sign.py; run keygen again");

// sig is r || s. mbedTLS is already linked for HTTPS, so this adds almost nothing to the image.
static bool signed_by_release_key(const uint8_t digest[32], const uint8_t sig[64]) {
  mbedtls_ecp_group grp; mbedtls_ecp_point q; mbedtls_mpi r, s;
  mbedtls_ecp_group_init(&grp); mbedtls_ecp_point_init(&q); mbedtls_mpi_init(&r); mbedtls_mpi_init(&s);
  const bool ok = !mbedtls_ecp_group_load(&grp, MBEDTLS_ECP_DP_SECP256R1) &&
                  !mbedtls_ecp_point_read_binary(&grp, &q, OTA_PUBKEY, sizeof OTA_PUBKEY) &&
                  !mbedtls_mpi_read_binary(&r, sig, 32) && !mbedtls_mpi_read_binary(&s, sig + 32, 32) &&
                  !mbedtls_ecdsa_verify(&grp, digest, 32, &q, &r, &s);
  mbedtls_mpi_free(&s); mbedtls_mpi_free(&r); mbedtls_ecp_point_free(&q); mbedtls_ecp_group_free(&grp);
  return ok;
}

// Arduino would mark a new image good at once; we do it ourselves after the self-test.
extern "C" bool verifyRollbackLater() { return true; }

struct Job { String url, version; uint32_t size; uint8_t sha[32]; };
static Job job;
static std::atomic<bool> busy;
static const char* state = "idle";
static std::atomic<uint32_t> done_bytes;
static String error_text;
static bool pending_verify;

static void ev(const char* type, const String& version, const char* error = nullptr) {
  JsonDocument d;
  d["version"] = version;
  if (error) d["error"] = error;
  emit_event(type, d);
}

static void fail(const char* why) {
  state = "failed";
  error_text = why;
  ev("ota_failed", job.version, why);
  { Preferences p; if (p.begin("sys")) p.remove("ota_target"); }
  busy = false;
}

static void ota_task(void*) {
  const esp_partition_t* part = esp_ota_get_next_update_partition(nullptr);
  esp_http_client_config_t c{};
  c.url = job.url.c_str();
  c.timeout_ms = 15000;
  const String ca = store_net().ca;                     // an https image address is checked like the hub's
  if (ca.length()) c.cert_pem = ca.c_str(); else c.crt_bundle_attach = esp_crt_bundle_attach;
  esp_http_client_handle_t h = esp_http_client_init(&c);
  esp_ota_handle_t ota = 0;
  const char* why = nullptr;
  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  mbedtls_sha256_starts(&sha, 0);
  static uint8_t buf[4096];
  if (!h || esp_http_client_open(h, 0) != ESP_OK) why = "download_failed";
  else {
    esp_http_client_fetch_headers(h);
    if (esp_http_client_get_status_code(h) != 200) why = "download_failed";
    else if (esp_ota_begin(part, job.size, &ota) != ESP_OK) why = "flash_failed";
    while (!why && done_bytes < job.size) {
      const int n = esp_http_client_read(h, (char*)buf, sizeof buf);
      if (n <= 0) why = "download_truncated";
      else if (done_bytes + n > job.size) why = "size_mismatch";
      else {
        mbedtls_sha256_update(&sha, buf, n);
        if (esp_ota_write(ota, buf, n) != ESP_OK) why = "flash_failed";
        done_bytes += n;
        vTaskDelay(1);
      }
    }
  }
  if (h) esp_http_client_cleanup(h);
  uint8_t got[32];
  mbedtls_sha256_finish(&sha, got);
  mbedtls_sha256_free(&sha);
  state = "verifying";
  if (!why && memcmp(got, job.sha, 32)) why = "sha256_mismatch";   // the signature over job.sha was checked before starting
  if (!why) { if (esp_ota_end(ota) != ESP_OK) why = "bad_image"; ota = 0; }
  if (ota) esp_ota_abort(ota);
  if (!why) {
    Preferences p;                                                    // remembered so a rollback can be reported
    if (!p.begin("sys") || !p.putString("ota_target", job.version)) why = "storage_failed";
    else { p.putBool("ota_cfg", g_cfg.rev > 0); p.putBool("ota_rtc", g_rtc_present); }
  }
  if (!why && esp_ota_set_boot_partition(part) != ESP_OK) why = "flash_failed";
  if (why) fail(why);
  else {
    state = "written";
    ws_bye("ota");
    delay(1000);
    esp_restart();
  }
  vTaskDelete(nullptr);
}

int ota_request(JsonObjectConst b, bool force, std::string& code, std::string& message) {
  auto no = [&](int status, const char* c, const char* m) { code = c; message = m; return status; };
  if (busy) return no(409, "ota_in_progress", "an update is already running");
  const char *url = b["url"] | "", *version = b["version"] | "", *sha = b["sha256"] | "", *sig = b["sig"] | "";
  const long size = b["size"] | 0L;
  int v[3];
  if (strlen(version) > 24 || !tc::parse_version(version, v)) return no(422, "validation_failed", "bad version");
  if (strncmp(url, "http://", 7) && strncmp(url, "https://", 8)) return no(422, "validation_failed", "bad url");
  uint8_t digest[32], signature[64];
  size_t n = 0;
  if (!tc::hex_decode(sha, digest, 32)) return no(422, "validation_failed", "sha256 must be 64 hex characters");
  if (mbedtls_base64_decode(signature, sizeof signature, &n, (const uint8_t*)sig, strlen(sig)) || n != 64)
    return no(422, "validation_failed", "sig must be 64 bytes of base64");
  const esp_partition_t* part = esp_ota_get_next_update_partition(nullptr);
  if (!part || size <= 0 || (uint32_t)size > part->size) return no(413, "payload_too_large", "image does not fit");
  if (!force && !tc::newer(version, TANKCTL_FW)) return no(409, "not_newer", "not newer than the running firmware");
  if (!HAVE_KEY) return no(422, "no_release_key", "this firmware was built without a release key");
  if (!signed_by_release_key(digest, signature))
    return no(422, "bad_signature", "signature does not match this firmware's release key");
  job.url = url; job.version = version; job.size = size;
  memcpy(job.sha, digest, 32);
  busy = true; state = "downloading"; done_bytes = 0; error_text = "";
  if (xTaskCreatePinnedToCore(ota_task, "ota", 8192, nullptr, 4, nullptr, 0) != pdPASS) { busy = false; return no(503, "overloaded", "not enough memory"); }
  ev("ota_started", job.version);
  return 202;
}

void ota_status_json(JsonObject o) {
  o["state"] = pending_verify ? "pending_verify" : state;
  o["bytes"] = done_bytes.load();
  o["total"] = job.size;
  if (error_text.length()) o["error"] = error_text; else o["error"] = nullptr;
}

void ota_boot() {
  esp_ota_img_states_t s;
  pending_verify = esp_ota_get_state_partition(esp_ota_get_running_partition(), &s) == ESP_OK && s == ESP_OTA_IMG_PENDING_VERIFY;
  if (pending_verify) return;
  Preferences p;
  if (!p.begin("sys") || !p.isKey("ota_target")) return;
  const String target = p.getString("ota_target");
  p.remove("ota_target");
  if (target != TANKCTL_FW) ev("ota_rolled_back", target);
}

// Healthy for 60 s in a row and either the hub has talked to us or the 180 s window is over (ota.require_hub = false).
void ota_poll() {
  if (!pending_verify) return;
  static uint32_t last_control, last_cutoff;
  static int healthy;
  static bool had_cfg, had_rtc, loaded;
  if (!loaded) {
    Preferences p;
    if (p.begin("sys", true)) { had_cfg = p.getBool("ota_cfg", false); had_rtc = p.getBool("ota_rtc", false); }
    loaded = true;
  }
  const bool ok = g_control_ticks != last_control && g_cutoff_ticks != last_cutoff && WiFi.status() == WL_CONNECTED &&
                  (!had_cfg || g_cfg.rev > 0) && (!had_rtc || g_rtc_present);
  last_control = g_control_ticks; last_cutoff = g_cutoff_ticks;
  healthy = ok ? healthy + 1 : 0;                                   // called every 2 s, so 30 = 60 s
  const bool late = mono_ms() >= 180000;
  if (healthy >= 30 && (g_authed_seen || late)) {
    if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) {
      pending_verify = false;
      { Preferences p; if (p.begin("sys")) p.remove("ota_target"); }
      ev("ota_applied", TANKCTL_FW);
    }
  } else if (late) esp_ota_mark_app_invalid_rollback_and_reboot();
}

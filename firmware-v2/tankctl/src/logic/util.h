#pragma once
// Small platform-free helpers (host-tested in test/test_logic.cpp).
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <string>

namespace tc {

inline bool parse_version(const char* v, int out[3]) { return sscanf(v, "%d.%d.%d", &out[0], &out[1], &out[2]) == 3; }
// True if `target` is strictly newer than `current` (3.0.10 is after 3.0.2). Anything else needs X-Force.
inline bool newer(const char* target, const char* current) {
  int a[3], b[3];
  if (!parse_version(target, a) || !parse_version(current, b)) return false;
  for (int i = 0; i < 3; i++) if (a[i] != b[i]) return a[i] > b[i];
  return false;
}

inline int hex_digit(char c) {
  return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}
inline bool hex_decode(const char* s, uint8_t* out, size_t n) {
  if (strlen(s) != 2 * n) return false;
  for (size_t i = 0; i < n; i++) {
    const int h = hex_digit(s[2 * i]), l = hex_digit(s[2 * i + 1]);
    if (h < 0 || l < 0) return false;
    out[i] = (uint8_t)(h << 4 | l);
  }
  return true;
}

// application/x-www-form-urlencoded value of `key`, decoded; "" if absent.
inline std::string form_value(const std::string& body, const char* key) {
  const size_t klen = strlen(key);
  for (size_t at = 0; at <= body.size();) {
    size_t end = body.find('&', at);
    if (end == std::string::npos) end = body.size();
    if (end - at > klen && !body.compare(at, klen, key) && body[at + klen] == '=') {
      std::string out;
      for (size_t i = at + klen + 1; i < end; i++) {
        if (body[i] == '+') out += ' ';
        else if (body[i] == '%' && i + 2 < end && hex_digit(body[i + 1]) >= 0 && hex_digit(body[i + 2]) >= 0) {
          out += (char)(hex_digit(body[i + 1]) << 4 | hex_digit(body[i + 2])); i += 2;
        } else out += body[i];
      }
      return out;
    }
    at = end + 1;
  }
  return "";
}

inline std::string html_escape(const std::string& s) {
  std::string o;
  for (char c : s) {
    if (c == '&') o += "&amp;"; else if (c == '<') o += "&lt;"; else if (c == '>') o += "&gt;";
    else if (c == '"') o += "&quot;"; else if (c == '\'') o += "&#39;"; else o += c;
  }
  return o;
}

// One history sample. Flags: 1 temp invalid, 2 tds invalid; 0x10 / 0x20 (internal) = that sensor was not fitted,
// and it is then left out altogether (04 "Sensors that are not fitted").
inline std::string history_line(const char* iso, int16_t temp_c100, uint16_t tds, uint8_t flags) {
  std::string s = std::string("{\"t\":\"") + iso + "\"";
  char b[24];
  if (!(flags & 0x10)) { snprintf(b, sizeof b, "%.2f", temp_c100 / 100.0); s += std::string(",\"water_temp\":") + (flags & 1 ? "null" : b); }
  if (!(flags & 0x20)) { snprintf(b, sizeof b, "%u", (unsigned)tds); s += std::string(",\"tds\":") + (flags & 2 ? "null" : b); }
  snprintf(b, sizeof b, ",\"flags\":%u}", flags & 3u);
  return s + b;
}

// A good clock is read once a minute. A failed read is retried soon, so one glitch cannot outlast the core's 60 s grace.
inline uint32_t rtc_poll_every_s(bool last_read_ok, bool ever_seen) { return last_read_ok || !ever_seen ? 60 : 5; }

// Output stage (03 §7): the schedule and override paths switch a relay at most once every 2 s, and respect
// min_on_s / min_off_s. `urgent` (cutoff, fail-safe, invalid config) is never delayed.
inline bool next_output(bool want, bool current, bool seen, uint64_t since_change_ms, uint32_t min_on_s, uint32_t min_off_s, bool urgent) {
  if (!seen || urgent || want == current) return want;
  uint64_t hold = (uint64_t)(current ? min_on_s : min_off_s) * 1000;
  if (hold < 2000) hold = 2000;
  return since_change_ms >= hold ? want : current;
}

// An event stamped before the clock was set gets its real time once the clock is good.
inline int64_t event_time(int64_t stamped, int64_t now, uint64_t ms_ago, int64_t build_utc) {
  return stamped < build_utc && now >= build_utc ? now - (int64_t)(ms_ago / 1000) : stamped;
}

// Feeding again within 10 s is refused, so a repeated request cannot empty the hopper.
inline bool feed_allowed(uint64_t now_ms, uint64_t last_ms /*0 = never*/) { return !last_ms || now_ms - last_ms >= 10000; }

// Self-restart after losing Wi-Fi: only if it had been up since boot (so a router that stays down cannot cause a restart
// loop), and only when a restart would undo nothing (`busy`: a manual switch, a tripped cutoff, someone on the setup hotspot).
inline bool wifi_restart_due(bool was_up, bool connected, uint64_t down_ms, bool busy) { return was_up && !connected && !busy && down_ms >= 600000; }

// Joining the hub (04 "Joining by hello"): what to do after each /hello or /announce call.
struct JoinStep { bool accepted; uint32_t delay_s; };
inline JoinStep join_next(bool was_announce, int http_code, const char* status /*hello reply*/) {
  if (was_announce) {
    if (http_code == 200) return {true, 300};
    if (http_code == 401) return {false, 5};            // hub no longer knows this token: introduce ourselves again
    return {true, http_code == 429 ? 120u : 30u};
  }
  if (http_code == 200 && !strcmp(status, "accepted")) return {true, 0};
  if (http_code == 200 && !strcmp(status, "rejected")) return {false, 3600};
  return {false, http_code == 429 ? 120u : 30u};
}

}

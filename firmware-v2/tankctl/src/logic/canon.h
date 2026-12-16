#pragma once
// Canonical JSON exactly as the hub computes it (hub/app/config.py: json.dumps sort_keys, compact, ensure_ascii).
// Number tokens are copied verbatim, so 0.0 stays "0.0" (a parse/re-print would lose that and change the hash).
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <algorithm>
#include <string>
#include <utility>
#include <vector>
#include "util.h"

namespace tc {

struct Canon {
  const char* p; const char* end; bool ok = true;

  void ws() { while (p < end && (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r')) p++; }
  bool eat(char c) { ws(); if (p < end && *p == c) { p++; return true; } return false; }

  static void unit(std::string& o, unsigned u) {                 // one UTF-16 code unit, Python style
    char b[8];
    if (u == '"') o += "\\\""; else if (u == '\\') o += "\\\\"; else if (u == '\n') o += "\\n"; else if (u == '\r') o += "\\r";
    else if (u == '\t') o += "\\t"; else if (u == '\b') o += "\\b"; else if (u == '\f') o += "\\f";
    else if (u >= 0x20 && u <= 0x7e) o += (char)u;
    else { snprintf(b, sizeof b, "\\u%04x", u); o += b; }
  }
  std::string string() {                                         // p at the opening quote
    std::string o = "\"";
    if (!eat('"')) { ok = false; return o; }
    while (p < end && *p != '"') {
      unsigned c = (unsigned char)*p++;
      if (c == '\\' && p < end) {
        const char e = *p++;
        if (e == 'u' && end - p >= 4) {
          c = 0;
          for (int i = 0; i < 4; i++) { const int h = hex_digit(*p++); if (h < 0) ok = false; c = c << 4 | (h & 15); }
        } else c = e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : (unsigned char)e;
      } else if (c >= 0x80) {                                    // raw UTF-8
        const int n = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : 1;
        c &= 0x3f >> n;
        for (int i = 0; i < n && p < end; i++) c = c << 6 | (*p++ & 0x3f);
        if (c > 0xffff) { c -= 0x10000; unit(o, 0xd800 | c >> 10); c = 0xdc00 | (c & 0x3ff); }
      }
      unit(o, c);
    }
    if (p < end) p++; else ok = false;
    return o + "\"";
  }
  std::string value(int depth, const char* skip_key) {
    ws();
    if (p >= end || depth > 8) { ok = false; return ""; }
    if (*p == '"') return string();
    if (*p == '{') {
      p++;
      std::vector<std::pair<std::string, std::string>> kv;
      if (!eat('}')) do {
        ws();
        std::string k = string();
        if (!eat(':')) ok = false;
        std::string v = value(depth + 1, nullptr);
        if (!skip_key || k != std::string("\"") + skip_key + "\"") kv.emplace_back(std::move(k), std::move(v));
      } while (ok && eat(','));
      else return "{}";
      if (!eat('}')) ok = false;
      std::sort(kv.begin(), kv.end(), [](const std::pair<std::string, std::string>& a, const std::pair<std::string, std::string>& b) {
        return a.first.compare(1, a.first.size() - 2, b.first, 1, b.first.size() - 2) < 0; });
      std::string o = "{";
      for (auto& e : kv) { if (o.size() > 1) o += ','; o += e.first; o += ':'; o += e.second; }
      return o + "}";
    }
    if (*p == '[') {
      p++;
      std::string o = "[";
      if (!eat(']')) {
        do { if (o.size() > 1) o += ','; o += value(depth + 1, nullptr); } while (ok && eat(','));
        if (!eat(']')) ok = false;
      }
      return o + "]";
    }
    const char* s = p;
    while (p < end && !strchr(",]} \t\r\n", *p)) p++;
    if (p == s) ok = false;
    return std::string(s, p);
  }
};

// "" on malformed input. `skip_key` drops one top-level member ("rev" for the content hash).
inline std::string canonical(const char* json, size_t len, const char* skip_key = nullptr) {
  Canon c{json, json + len};
  std::string o = c.value(0, skip_key);
  c.ws();
  return c.ok && c.p == c.end ? o : "";
}

}

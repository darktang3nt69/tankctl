# S1 spike: device HTTP/WS under load

Question (docs/architecture-v2/09 §7, 10 §5 phase 0): can `esp_http_server` + WebSocket serve 3 WS + 6 HTTP clients at 5 Hz for 72 h while a 1 s control task on its own core stays within ±50 ms, with heap floor ≥ 60 KB and no WDT resets?

## Run
```powershell
$env:TANKCTL_WIFI_SSID="<ssid>"; $env:TANKCTL_WIFI_PASSWORD="<pw>"   # never commit these
pio run -t upload; pio device monitor                                # prints the device IP
node load.mjs <device-ip> 72                                         # writes spike.csv, prints PASS/FAIL
```
Smoke first: `node load.mjs <ip> 0.05` (3 min).

## Build without PlatformIO (arduino-cli)
Compiles clean on esp32 core 3.3.12 (937 KB, 71 % flash, 14 % RAM; WS support present). Copy `src/main.cpp` to `spike/spike.ino`, then:
```powershell
arduino-cli compile -b esp32:esp32:esp32 --build-property "build.extra_flags=-DWIFI_SSID=\`"$env:TANKCTL_WIFI_SSID\`" -DWIFI_PASSWORD=\`"$env:TANKCTL_WIFI_PASSWORD\`"" --upload -p COMx .
```
The PlatformIO pin (core 2.0.17) is untested; core 3.x is what was verified.

## Smoke results (2026-12-14, core 2.0.17, real ESP32)
- Control jitter max 235 µs, heap floor 204 KB, no resets.
- 3 WS + 6 HTTP clients at 5 Hz **exceeds the 7-socket budget** (LRU purge evicts WS). Mitigated with `Connection: close`; still ~0.7 % HTTP errors at 6 concurrent clients.
- 3 WS + 3 HTTP: 0 WS reconnects, HTTP errors ≈ 0.1 %. The realistic hub load is 1 WS + 1 HTTP client; run the soak as `node load.mjs <ip> 72 3 3`.

## Notes
- If the first build fails with `httpd_ws_*` undefined / no `is_websocket` field, WS support is not compiled into the pinned Arduino core: that **is** the spike result: switch to the fallback in 01 §9 (ESPAsyncWebServer behind the same interface, or outbound WS).
- GPIO 26 toggles each tick: put a logic analyser on it for ground-truth jitter.
- `/state` fields: heap floor, largest block (fragmentation), jitter histogram, `reset_reason` (4 = WDT panic, 1 = power-on).
- Extra manual tests: unplug AP for 60 s and restore (reconnect), `kill -9` the load script mid-run (half-open sockets must be purged by `lru_purge_enable`).
- Pass → proceed to phase 1/2. Fail → keep core + hub design, change transport only.

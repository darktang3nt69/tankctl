# S1 spike: device HTTP/WS under load

Question (docs/architecture-v2/09 §7, 10 §5 phase 0): can `esp_http_server` + WebSocket serve 3 WS + 6 HTTP clients at 5 Hz for 72 h while a 1 s control task on its own core stays within ±50 ms, with heap floor ≥ 60 KB and no WDT resets?

## Run
```powershell
$env:TANKCTL_WIFI_SSID="<ssid>"; $env:TANKCTL_WIFI_PASSWORD="<pw>"   # never commit these
pio run -t upload; pio device monitor                                # prints the device IP
node load.mjs <device-ip> 72                                         # writes spike.csv, prints PASS/FAIL
```
Smoke first: `node load.mjs <ip> 0.05` (3 min).

## Notes
- Not built yet in this repo (no PlatformIO on the authoring machine). If the first build fails with `httpd_ws_*` undefined / no `is_websocket` field, WS support is not compiled into the pinned Arduino core: that **is** the spike result: switch to the fallback in 01 §9 (ESPAsyncWebServer behind the same interface, or outbound WS).
- GPIO 26 toggles each tick: put a logic analyser on it for ground-truth jitter.
- `/state` fields: heap floor, largest block (fragmentation), jitter histogram, `reset_reason` (4 = WDT panic, 1 = power-on).
- Extra manual tests: unplug AP for 60 s and restore (reconnect), `kill -9` the load script mid-run (half-open sockets must be purged by `lru_purge_enable`).
- Pass → proceed to phase 1/2. Fail → keep core + hub design, change transport only.

# TankCtl v2 firmware (ESP32)

The pure core from `../core`, wrapped in the device API of `docs/architecture-v2/03` and `04`.
**Not yet run on a board**: it compiles and its platform-free parts are host-tested.

## Build and flash

Needs `arduino-cli` with `esp32:esp32` 3.x and the libraries ArduinoJson 7, OneWire and DallasTemperature.
The repository path must not contain spaces.

```powershell
pwsh build.ps1                      # compile only; image: build/tankctl.ino.bin
```

```powershell
pwsh build.ps1 -Port COM5           # compile and flash over USB
```

The first flash must be over USB: it installs the partition table (two 1.5 MB app slots) and a bootloader with rollback.

## Set up and join (from a phone)

1. Power the board. The serial monitor (115200) prints `join WiFi 'TankCtl-XXXX' (password ...)`. The password is
   created on first boot and stays the same, so write it on the box.
2. Join that WiFi and open `http://192.168.4.1/`. Pick your WiFi, enter its password and the hub address.
   The hub address **must be `https://`**. If the hub's certificate is from your own CA, paste that CA (PEM).
3. In the web app, accept the new tank, then give it a config.

The device asks `POST /api/v1/hello` every 30 s until accepted, then reports `POST /api/v1/announce` on every
IP change and every 5 minutes. No credentials are compiled in; WiFi and the device token are stored in NVS.

BOOT button: hold 5 s for the setup page again, 15 s for a factory reset (WiFi, token and config erased).
The setup page also opens by itself when there is no saved WiFi, or WiFi stays unreachable for 90 s after power-up.
Relays follow their schedules throughout.

Changing the hub address on the setup page also creates a new device token, so the old hub can no longer control
the tank. Accept it again in the web app.

`min_on_s`, `min_off_s` and a 2 s minimum between switches apply to schedules and manual switching; cutoff and
fail-safe are never delayed.

## Wiring

Relay pins come from the config (2, 4, 5, 12-14, 16-19, 25-27, 32, 33; 2, 5 and 12 are read at power-up, so test a power-cycle). DS18B20 data on GPIO 23, TDS on an ADC1 pin,
DS3231 on SDA 21 / SCL 22. The DS3231 is optional: without it, schedules wait in fail-safe until NTP answers.

Sensors and the feeder are optional too. A sensor that is not in the config is left out of state, samples and
history. The servo feeder (`feeder` in the config) takes any free relay pin; power the servo from 5 V, not from the
board's 3V3. It gets pulses only while feeding, and `POST /api/v1/feeder` is refused for 10 s after a feed.

## Signing and updates

Once, keeping the private key **outside the repository** and backed up:

```powershell
python tools/sign.py keygen $HOME/tankctl-release.pem
```

That writes `ota_pubkey.h` (public half only). Build and USB-flash once so the device has it; a build without it
refuses all updates. For each release:

```powershell
pwsh build.ps1 -Version 3.0.1
```

```powershell
python tools/sign.py $HOME/tankctl-release.pem build/tankctl.ino.bin
```

Upload the `.bin` on the web app's Updates page with that version and the printed signature. An older version
installs only as a rollback (the hub sends `X-Force: 1`). A new image must run healthy for 60 s within 3 minutes
(control and cutoff ticking, config loaded, RTC and WiFi as before), otherwise the previous one comes back and the
device reports `ota_rolled_back`. Keeping WiFi down during those 3 minutes therefore rolls an update back.

## Tests

```powershell
pwsh run_tests.ps1                  # needs: pip install ziglang jsonschema
```

```powershell
pwsh ../core/run_tests.ps1          # the core itself
```

## Not done

- Nothing has run on hardware: pins, WebSocket load, TLS against the real hub, OTA and rollback all need a bench test.
- Not implemented from doc 04: `/token/rotate`, `/wifi`, `/diag/log`, `/diag/coredump`, `/metrics`, the mini-UI.
  `/diag` is minimal and `state` has no `next_edge`.
- The image is about 1.4 MB: it fits the 1.5 MB slot but is over the 1.3 MB budget of 03 §16.

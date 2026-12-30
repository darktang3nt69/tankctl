# TankCtl hub UI: design notes

Source: [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) searches for an IoT monitoring dashboard
(palette "dark tech + status green", type pairing Fira Code / Fira Sans, style "Real-Time Monitoring", density 6, motion 3).

Taken: palette, type pairing, always-visible live/connection state, critical alerts first, icon + word for every status,
44 px touch targets, skeleton and empty states, confirm before destructive actions.

Rejected: the suggested "operations landing page" layout (this is a control panel, not a marketing page),
glassmorphism (blur costs legibility for readings) and blinking status effects (only the live dot pulses, and not under reduced motion).

Colour roles: primary = running/normal, warning = amber, destructive = red. Tokens live in `src/index.css`.

## Revision 2026-12-15: questioning the defaults

The first pass took the search tool's top suggestion (dark slate, green accent, glass cards, monospace everywhere).
Reviewing it with the frontend-design lens led to these choices:

- **Overview opens with one sentence** ("All good. Living room is 25.0 °C." or the problem, linking to where to deal with it), not fleet counters.
- **Colour has jobs.** Water blue (`primary`) is the brand, links, selection and data lines. Green (`success`) means only "running fine". Amber is `warning`, red `destructive`. Dark is a deep ink blue, light a cool white.
- **Type.** Fira Sans for headings and text. Fira Code only for numbers and codes, where aligned digits help.
- **The temperature is the page's one memorable thing**: a large reading, a word (Within range / Too warm / Too cold) and a bar showing where it sits between the alert limits (`TempBand`). Readings are not in cards; cards are kept for things you can press.
- **Plain words.** "Auto-off" for the cutoff, "Re-enable", "Switched manually", "Back to schedule", "Use the hub's settings". Alert text names the sensor in words.
- **Alerts and Notifications are separate pages.** Alerts = what is wrong now and what to watch; Notifications = where messages go.
- **Theme follows the system by default**; the header switch overrides it.

## Settings page (2026-12-15)

`/settings`, gear icon in the header (the theme toggle hides on phones, where the gear and Settings > Display replace it). Sections, top to bottom: Display, Tanks, Alert timing, Account, Data and backup, About this hub, with a sticky jump bar (links to `#id`; Overview links such as `/settings#data` scroll there).

- **Display** (this browser only, `lib/prefs.ts`): theme, temperature unit (C/F), clock (24/12 h). The hub stores C and 24 h; only readouts, the temperature band, history charts and next-change times convert. Alert limits and alert message text stay in C and say so.
- **Tanks**: device info (address, firmware, last seen, uptime), restart, remove (keep or delete history), add.
- **Alert timing** (hub `settings` table): quiet hours hold warnings, never criticals; a held alert is sent when the window ends. "Remind me again" is the re-notify interval (0 = never) and replaces the per-rule cooldown.
- **Data and backup**: retention days (applied by the daily job), delete-older-than now (confirmed), latest backup and a fresh download.
- **Account**: change password (ends all sessions), access tokens (shown once), sign out everywhere.
- **About**: version (`TANKCTL_VERSION`, set by `--build-arg VERSION=` in the image build), uptime, tanks, readings stored, database size.

### Backup and restore

The hub's whole state is one SQLite file (tanks and device tokens, config history, events, readings, alert rules and state, notification targets, settings, the password and access tokens), so backup and restore work on the whole file.

- **Backup:** automatic once a day (newest 14 kept) plus "Download a copy now". The file holds secrets (device tokens, webhook addresses, password hashes): treat it as private.
- **Restore:** from the hub's own list or an uploaded file. The file is checked first (intact SQLite, has the hub's tables, has a user); a refused file changes nothing. The current data is saved as `before-restore-*.db` (newest 3 kept, shown in the same list) so a wrong restore can be undone. Everyone is signed out and the password becomes the backup's. Tank connections restart from the restored list.
- **Not in a backup:** display choices (theme, unit, clock) live in the browser.

## UX pass (2026-12-15)

- **Session expiry** keeps the page mounted and covers it with the sign-in box (`Login expired`, the page behind is `inert`), so unsaved edits survive. Signing out on purpose still shows the plain login page.
- **Old data** is said in words (`StaleNote`: "Old data: last update 3 min ago"), never by fading, which broke contrast. Offline tanks already say "last seen".
- **Typed confirmation** for the two irreversible deletes: removing a tank with its history (type the tank name) and deleting readings now (type `delete`). `Confirm` takes a `typed` prop.
- **Overview** shows a first-run checklist (add a tank, phone alerts, download a backup) until done or skipped ("Skip setup", remembered in this browser), and a one-line backup nudge when automatic backups stopped (3 days), or no copy was ever downloaded from this browser, or the last download is over 30 days old (`backupNudge`; the download time lives in `localStorage`).
- **Activity** is grouped by day (Today / Yesterday / date).
- **History charts** draw the temperature alert limits (dashed, and they widen the plot so they are always visible) and a dashed mark where an alert started, with a words line under the chart.
- **Alert limits** show the converted value next to the field when the unit is F; the limits themselves stay in C.
- **Time fields** (quiet hours, schedule windows) show the chosen 12 h form next to the native input, which follows the OS locale.
- Disabled "Restart device" says why; "Until next schedule change" is hidden when there is no schedule or no trusted clock.

## More features (2026-12-16)

- **Edit a tank** (Settings > Tanks): name, address, token; only changed fields are sent, and an empty token keeps the current one. The hub restarts that tank's connection.
- **Every alert rule can be tuned:** temperature (°C) and TDS (ppm) limits, Wi-Fi signal threshold, and how long each rule waits before alerting. An empty limit box means no limit.
- **History:** a Custom range (two dates, about 300 points), and "Download CSV" of what is shown, in the chosen temperature unit.
- **Notes** (water change, feeding, filter, dosing, other): added from the Tank page, shown in Activity (deletable there) and as short marks on the charts. They are events of type `note` from source `user`.
- **Installable:** `manifest.json` and PNG icons; `theme-color` follows the theme in use.
- **Wide screens** (1024 px up) get a sidebar with the pages and tanks.
- Chart times use the browser's locale.


## Feed, maintenance and firmware (2026-12-16)

- **Feed** and **Start maintenance** sit above the controls on the tank page; the label says what goes off and for how long. While one runs, a banner shows the countdown and a Done button.
- The "off" is a device override with a time limit, so the device switches back even if the hub or network dies.
- Relays, minutes and the maintenance reminder (days, time, every N weeks) are set on the tank's Schedule page. A reminder only sends a message; nothing switches off until someone presses the button.
- During maintenance, warnings for that tank are held. Critical alerts still go out.
- **Firmware** (Settings): upload a `.bin` with its signature, then update one tank at a time after a confirm. The device checks the signature; the ESP32 firmware that does this is not written yet.
- Firmware files live in the hub's data volume and are not part of the database backup.
- **Rollback:** picking an older uploaded version turns the button into **Roll back**; the confirm says so, and only then does the hub send `X-Force: 1`. A new image that fails its self-check is rolled back by the device itself and shows in Activity. The newest three versions, and any a tank is running, are marked **kept**: deleting one needs its number typed.
- **Updates page** (`/updates`, sidebar; from Settings on phones): per-tank version and update buttons, releases with date and notes, and the history of updates and rollbacks across tanks.
- **New tanks:** a device that says hello shows as a banner on every page until it is accepted or rejected; there is no dismiss. It survives hub restarts, and a notification is sent once. Nothing is connected to before Accept. A rejected device stays hidden until it returns with a new token.
- **Test relay** (Schedule and pins): flips the relay for 3 seconds to confirm the wiring. Disabled while the pin is unsaved or the relay is already switched by hand.
- **Acknowledgement:** each push is tracked per tank: sent, acknowledged (the tank accepted it), then installed and confirmed (the tank reports that version), or refused, no acknowledgement, rolled back, or not confirmed in 15 minutes. It survives page reloads and hub restarts, goes into the history, and the end result is sent to the notification targets.
- **Sensors not fitted** are not shown, charted or alerted on. While a tank is offline both readings show as dashes.
- **Feeder** (optional, Schedule and pins): servo pin, rotation in degrees, portions, and a test button. When set, the Feed button also dispenses food.
- **First setup:** a tank with no settings shows "Set up this tank": which relays, their pins and NO/NC, the relay board's trigger level, and the temperature probe.

## Look pass (2026-12-16)

- Two corner sizes: `rounded-2xl` for panels, `rounded-lg` for controls. One content width (`max-w-5xl`). Phones have a bottom tab bar (Overview, the tank, Alerts, Settings). One elevation for everything you can read or press as a unit (`shadow-surface` + a hairline ring) over a faint water-blue glow at the top of the page.
- A running relay tints its card green, so the state reads across the room; the word On/Off stays.
- Tank page: name and page links on one line, Feed and maintenance as two large tiles, Activity beside the controls from 1280 px, with an icon per kind of event, in its own scrolling box with the day pinned.
- The tank header is water (`components/Water.tsx`): rays while the light is on, faster waves and bubbles while the pump runs, grey and still when the tank is not reachable. Decoration only, state is always written out too. All motion stops under reduced motion.
- Widgets (`components/widgets.tsx`, ideas from typeui.sh's widget layouts, drawn here): a 24 h dial on each relay card (schedule in blue, dot for now), up to four fact tiles under the header, and a countdown ring while feeding or maintenance runs.
- Inner pages start with a quiet, still title row (`PageHeader`); water is only the tank and the sign-in screen. With one tank the overview also shows its activity. History lines have a soft fill.

## Aquarium theme (current)

- Dark first. Surfaces: page `#0A0F14`, sidebar `#101820`, panel `#151F28`, interactive `#1C2933`. Accent teal `#36D6C3`; charts aqua `#55B8E8`. `#6F7D89` is not used for text: it fails contrast on panels.
- Geist and Geist Mono, self-hosted, tabular numerals everywhere.
- Overview is all tanks: a compact card each (readings, switches with today's timer drawn under each one that has a timer, a Set or Change times link, alerts, last heard). Detail, history and activity live on the tank page. Only what a tank reports.
- Stopping a pump, air or heater from a switch asks first.

## Clarity and polish pass (2026-12-22)

- **Header** holds where you are, the live state and the theme. Alerts (with its count) and Settings are in the menu only: the sidebar, or the tab bar on phones. Signing out is in Settings, Account.
- **The overview's first sentence names the tank and the problem**, not a count. Up to three tanks are named.
- **Rule names** are shown in plain words (`ruleName`, the same words as the notifications); the stored names do not change.
- **Alert limits** are the same rows everywhere (`RuleRow`): what it is set to, a switch, limits behind Edit.
- **Switching equipment** is the same on the overview and the tank page: at once, for one hour. "How long" offers other times. Stopping a pump, air or heater always asks first.
- **Motion:** 200 ms at most, ease-out, fade with a slight scale or a 4 px rise. Buttons shrink to 97 % when pressed. Lists do not appear one by one.
- **Placeholders** (`Loading as="..."`) have the size of the page that is coming.
- **`--input`** (field borders, the off switch) has at least 3:1 contrast against panels and the page in both themes. In dark, fills made from it are 12 % or less, except a pressed or hovered button.
- The settings, history, notification and update pages are separate files, fetched after the first page is up.
- **First download:** Motion's engine is fetched after the first page (dialogs and the switch move with CSS), the phone's drawer is fetched on phones only, and the build makes brotli copies the hub serves.
- **Saved answers** (`useSavedQuery`): tank cards start from the last visit's settings so they do not grow while loading. For showing only, never to fill a form; signing out clears them.

## Motion (2026-12-22)

- **Libraries:** Motion (`components/motion.tsx`) for the sliding highlight (`Pill`) and for things that open, close, arrive or leave (`Reveal`, `Folding`); Radix for the explanation popover (`ui/hint.tsx`) and the folded menu's names (`ui/tip.tsx`); NumberFlow for readings. Use only `m` from `motion/react-m`, never `motion`: that would put the whole engine back in the first download.
- **State is never told by a library.** The switch, badges and the temperature marker are CSS, so they are right even when Motion's file cannot be fetched.
- **Only things you can press react to the pointer.** Cards and rows that do nothing do not lift or light up. Everything pressable shrinks to 97 % (`Button`, or the `press` class).
- **Settings sections are one page** (`pageKey`): the menu stays and its highlight slides, only the section changes. History keeps the old chart until the new range has arrived.
- Changing the theme crossfades the page (`lib/fade.ts`). Reduced motion, from the device or from Settings, turns all of this off.

## Pop-ups (2026-12-22)

Bottom right, above the phone tab bar and above a Save bar. The title names the setting and its new value; the line below names the tank and what it means. `components/notice.tsx` holds the wording. Anything that means fewer messages (an alert off, reminders off, a pause) is grey and dashed with a crossed bell, never a green tick. A tank value equal to the global one is not kept, so "Custom" always means different.

## Polish after the Hallmark audit (2026-12-30)

Phones give everything pressable 44 px. Facts in one line are joined by commas, not middle dots. No box inside a card, no arrow after a link, no overshoot, no animated height or width; nothing but the water moves for longer than 200 ms. Apostrophes are typographic.

## Restyle (2026-12-30)

Layout ideas from openGym's home screen (big number, trend, small chart, week strip); colours, water and wording stay ours. The look before it is the git tag `web-before-restyle`.

- **Temperature** (`TempCard`, replaces `TempBand`): reading, a word, the change since yesterday, and the last 24 hours between the dashed alert limits. The same card on the overview and the tank page. An old reading says "Last reading" and is never called fine.
- **Feeder this week** (`FeedWeek`): fed, missed or nothing given, per local day, from the hub's `fed` and `feed_missed` events. Only on tanks with a feeder; feeding by hand is not counted.
- **Feed in the middle of the phone's tab bar** (`FeedTab`): always asks which tank, also with one, so a stray tap never drops food. With several tanks the bar also has Updates.
- **Flat panels:** no hairline ring, no shadow in dark, a faint one in light. Page titles are bigger, without an icon or a rule.
- The tank page keeps readings, feeding and controls on the left; facts, the week and activity on the right.

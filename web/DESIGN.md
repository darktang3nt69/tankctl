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

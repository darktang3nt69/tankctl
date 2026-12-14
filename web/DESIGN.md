# TankCtl hub UI: design notes

Source: [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) searches for an IoT monitoring dashboard
(palette "dark tech + status green", type pairing Fira Code / Fira Sans, style "Real-Time Monitoring", density 6, motion 3).

Taken: palette, type pairing, always-visible live/connection state, critical alerts first, icon + word for every status,
44 px touch targets, skeleton and empty states, confirm before destructive actions.

Rejected: the suggested "operations landing page" layout (this is a control panel, not a marketing page),
glassmorphism (blur costs legibility for readings) and blinking status effects (only the live dot pulses, and not under reduced motion).

Colour roles: primary = running/normal, warning = amber, destructive = red. Tokens live in `src/index.css`.

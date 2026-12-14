# 08 — Web Frontend (`tankctl-web/`)

Single-user, single-browser dashboard. Added/rebuilt via the shadcn migration (PR #16, `0d03c8d`); design docs in `docs/superpowers/specs/2026-08-30-shadcn-migration-design.md`, `2026-09-04-visual-redesign-plan.md`, UI spec in `docs/ui/`. Note `agents.md` describes a different, never-built **Next.js** target; the real app is Vite + React Router.

## Stack

React 19 · TypeScript 6 · Vite 8 · Tailwind CSS 4 (`@tailwindcss/vite`) · shadcn/Radix (`src/components/ui/*`, `components.json`) · TanStack Query 5 · react-router-dom 7 · react-hook-form + zod · recharts · date-fns · sonner (toasts) · next-themes · motion · oxlint. No test runner configured.

```
cd tankctl-web
npm install
npm run dev      # vite
npm run build    # tsc -b && vite build
npm run lint     # oxlint
```
Env (`.env.development`): `VITE_API_BASE=http://localhost:8000`, `VITE_WS_URL=ws://localhost:8000/ws`. If unset: same-origin API and `ws(s)://<host>/ws`.

## Routes (`src/App.tsx`)

| Path | Component | Purpose |
|------|-----------|---------|
| `/` | `routes/Overview` | Grid of `TankCard`s with status pill + live sparkline, search/filter, Register Tank modal |
| `/tanks/:deviceId` | `routes/TankDetail` | Header stat tiles (temp, TDS, last seen) + tabs |
| `/alerts` | `routes/Alerts` | Event/warning feed with dismiss/ack |
| `/settings` | `routes/Settings` | Timezone + accent colour (localStorage only) |
| `*` | `NotFound` | |

Tank detail tabs (`features/tank-detail/`): **Light** (schedule, on/off now), **Water** (water-change schedules weekly/custom/interval, history calendar, test-kit readings with safe/caution/danger bands from `lib/waterQuality.ts`), **Relays** (relay config CRUD incl. fail-safe fields, push config), **Commands** (history + manual commands).

## Data flow

- `src/api/*.ts` — thin typed wrappers over `api.get/post/put/patch/delete` in `api/client.ts` (JSON fetch, throws `ApiError(status, body)`). `api/types.ts` mirrors backend schemas by hand (no codegen — can drift).
- TanStack Query is the single source of truth for rendered data. Polling: devices and events every 30 s, telemetry summary 60 s, raw telemetry fetched once then **appended live** from WS (`useTankTelemetry`, `useLiveSparkline`).
- `ws/LiveEventsProvider` — one WebSocket for the app; exponential reconnect (1 s → 15 s cap); after 3 failed attempts status = `polling-fallback` so consumers keep polling ("never silently stop updating"). `useLiveEvent(names, cb)` subscription hook.
- `ws/useGlobalLiveSync` — maps events to query invalidations (`device_online/offline` → devices; `relay_state_changed`, `light_state_changed`, `shadow_*` → shadow; `device_warning`, `attention_dismissed` → events).
- `features/shared/useCommandAck` — after POSTing a command (202), waits for matching `command_executed`/`command_failed` WS event (by command+value) with a timeout instead of treating HTTP 202 as done. Nothing in the backend currently emits `command_failed` for real delivery failure, so failures show as `timeout`.

## Notable features

- **Register Tank modal** (`RegisterTankModal`, `lib/firmwareTemplate.ts`): after `POST /devices`, fetches the bundled firmware (`public/firmware/tankctl_esp32.ino` or Arduino variant — **copies** of `firmware/`, must be refreshed by hand) and string-replaces `WIFI_SSID`, `WIFI_PASSWORD`, `DEFAULT_TANK_ID`, MQTT password, producing a downloadable ready-to-flash `.ino`. Credentials never leave the browser except the MQTT password already returned by the API.
- Per-tank icon, name, location (device metadata).
- Preferences: timezone & accent colour in `localStorage` (`tankctl:timezone`, `tankctl:accent-color`).
- Event labels: `lib/eventLabels.ts` maps backend event names to human text.

## Gotchas

- No auth: the UI talks to an open API.
- `public/firmware/*.ino` duplicates repo firmware; drift is likely.
- Types in `api/types.ts` are hand-maintained.
- The user's worktree notes say active frontend work happens on the shadcn worktree, not `main`; confirm which tree you're editing.

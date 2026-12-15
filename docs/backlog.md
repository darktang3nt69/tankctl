# Backlog (not done yet)

Written 2026-12-15. Items are things we chose to leave for later, with why.

## Web
- **Alert markers and limit lines on the history charts.** The tank page now shows limits in the temperature band; the history chart still has neither. Needs the events endpoint joined to the chart's time range.
- **Sidebar navigation on wide screens.** Header links are enough for four pages; revisit when there are more than five top-level pages.
- **`theme-color` follows the light/dark toggle.** The meta tag is fixed to the dark colour; the browser bar stays dark in light theme. Update it from the theme switch.
- **Chart and axis labels in the user's own locale.** `whenLabel` in `web/src/lib/chart.ts` is fixed to `en-GB`; use the browser's language.
- **Row-level `transition-all` in shadcn primitives** (`button.tsx`, `badge.tsx`). Cosmetic; list the properties if animation ever looks heavy.

## Ops
- **Hub NetworkPolicy: live since 2026-12-15 (networkpolicy.yaml + ciliumpolicy.yaml).** Kubelet probes reach the pod as Cilium identity "world" (not host), so `ciliumpolicy.yaml` opens 8080 to host/remote-node/world; pod IPs are not routable from outside the cluster. Tighter option: find why the probe is labelled world and allow only the host entity. Egress is locked to DNS, devices (192.168.2.0/24:80) and internet :443 (not private ranges): update it if devices move subnet or a self-hosted ntfy on the LAN is added.
- **`git push` of `re-arch`.** About 25 commits exist only on this machine.
- **Deploy hub 0.1.3** (duplicate-target fix, favicon, back link, history, chart readout, UI audit fixes). Planned for end of day 2026-12-15.

## Firmware
- **Real ESP32 firmware for v2.** Flash only after the soak test ends (about 2026-12-17 19:17 IST) so it is not interrupted.

## Skill evaluation (2026-12-15)
Source: https://snyk.io/articles/top-claude-skills-ui-ux-engineers/

| Skill | Verdict for this app |
|---|---|
| Vercel `web-design-guidelines` | **Adopted** in `.claude/skills/web-design-guidelines`. Audits finished code against concrete rules; on first use it found a missing deep link (history range), password-manager prompts on non-login fields, missing `color-scheme`, `touch-action`, dialog overscroll and heading wrap. |
| UI/UX Pro Max | Already used for design direction and UX lookup (installed globally, not copied here). Complements the one above. |
| Anthropic `frontend-design` | Skip. Pushes bold, distinctive aesthetics; this app follows a fixed design spec (`docs/architecture-v2/07-ui.md`). |
| Vercel `react-best-practices` | Skip. Aimed at Next.js server rendering; ours is a small Vite SPA. |
| Vercel `composition-patterns` | Skip for now. Little payoff at this component count. |
| AccessLint | Later, maybe. Strong WCAG audit but runs `npx -y @accesslint/mcp@latest` (unpinned remote code) and needs a browser MCP. Pin a version before trying. |
| Bencium UX Designer | Skip. 72 stars, no licence. |
| Vercel React Native | Not applicable. |

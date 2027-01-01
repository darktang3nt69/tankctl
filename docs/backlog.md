# Backlog (not done yet)

Written 2026-12-15. Items are things we chose to leave for later, with why.

## Web
- **Row-level `transition-all` in shadcn primitives** (`button.tsx`, `badge.tsx`). Cosmetic; list the properties if animation ever looks heavy.

## Ops
- **Hub NetworkPolicy: live since 2026-12-15 (networkpolicy.yaml + ciliumpolicy.yaml).** Kubelet probes reach the pod as Cilium identity "world" (not host), so `ciliumpolicy.yaml` opens 8080 to host/remote-node/world; pod IPs are not routable from outside the cluster. Tighter option: find why the probe is labelled world and allow only the host entity. Egress is locked to DNS, devices (192.168.2.0/24:80) and internet :443 (not private ranges): update it if devices move subnet or a self-hosted ntfy on the LAN is added.

## Firmware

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

## Left from the security review (2027-01-01)

- The hub sends a tank's token to any host that answers `/info` with that id. Needs the board to prove it holds the token first (firmware and hub change).
- A forged SNTP reply can move the board's clock. The design says SNTP wins over the RTC; changing that is a design decision.
- Idle unauthenticated connections can push the hub's WebSocket off the board (7 sockets, least recently used is purged).
- `hub/requirements.txt` pins versions but not hashes.

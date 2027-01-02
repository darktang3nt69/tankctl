# Backlog (not done yet)

Written 2026-12-15. Items are things we chose to leave for later, with why.

## Web
- **Row-level `transition-all` in shadcn primitives** (`button.tsx`, `badge.tsx`). Cosmetic; list the properties if animation ever looks heavy.

## Ops
- **Hub NetworkPolicy** (networkpolicy.yaml). Egress is locked to DNS, devices (192.168.2.0/24:80) and internet :443 (not private ranges): update it if devices move subnet or a self-hosted ntfy on the LAN is added.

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

- The token proof (`/info?nonce=`) does not bind the board's address: a host that can relay the nonce to the real board still passes.
- A forged SNTP reply can still move a trusted clock by up to 10 minutes per sync.
- `hub/requirements.txt` pins versions but not hashes.
- A device that signed out still receives web push alerts until it is removed on the Notifications page.
- Whoever holds a tank's token can declare a heater's pin as another kind, or re-arm a tripped relay, and so pass its time limit. Stopping that needs a step at the board itself.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

TankCtl is a self-hosted water-tank controller: an ESP32 that runs its own timers and safety rules, a hub (FastAPI + SQLite) and a React web app. No MQTT, no Postgres: the hub talks to the board over HTTP and a WebSocket. The design is in `docs/architecture-v2/`.

## Layout

- `firmware-v2/core` (pure C++ rules, plus `sim/device_sim.py`), `firmware-v2/tankctl` (ESP32 sketch), `hub/`, `web/`, `contract/`, `deploy/`.
- `docs/backlog.md` lists what was left for later.
- The v1 system (MQTT, Postgres, its firmware and docs) is only in git history.

## Commands

```bash
python hub/dev.py                                   # simulated tanks + hub on :8080 (build the core first)
cd web && npm run dev                               # web app against that hub
python hub/dev_load.py sim 500                       # load test: 500 boards, then in a second shell: hub 500
python -m unittest discover -s hub/tests
python contract/check.py
cd web && npm test && npm run build
pwsh firmware-v2/core/run_tests.ps1                 # needs: pip install ziglang
pwsh firmware-v2/tankctl/run_tests.ps1
pwsh firmware-v2/tankctl/build.ps1 -Version X.Y.Z   # -Port COMx also flashes
```

Linters: `python -m ruff check hub contract firmware-v2 deploy` (`ruff.toml`, needs `pip install ruff`) and `cd web && npm run lint`. The C++ has none.
There is no CI workflow. Don't invent one.

## Hooks

- git pre-commit (`tools/precommit.py`): blocks hardcoded secrets, lints changed files, runs the contract check when `contract/` changes. Install per clone: `printf '#!/bin/sh\nexec python tools/precommit.py\n' > .git/hooks/pre-commit`
- Claude PreToolUse (`.claude/hooks/ask_deploy.py`): asks before flashing, `kubectl` changes and image pushes.

## Rules

- The board is the authority on relays: safety limits and timers live in `firmware-v2/core`, never only in the hub or the web app.
- A change to the settings format goes through `contract/` first; both sides are checked against it.
- Deploying the hub and flashing a board are separate, deliberate steps. Merging does neither.

## Assistant tooling active in this repo

- **ponytail** — default coding style here: smallest working diff, stdlib/native/existing-dependency first, no speculative abstractions. Applies to all code changes unless you ask for the full version of something.
- **superpowers** — brainstorming before new features, systematic-debugging before bug fixes, TDD for implementation work; invoked automatically when the task matches.

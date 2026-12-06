# Third-Party Attribution & Fork Notice

## Unofficial Fork Statement

**UniversalKi** is an independent, unofficial open-source fork derived from the MIT-licensed source code of **T3 Code** ([github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code)).

UniversalKi is **not affiliated with, endorsed by, sponsored by, or maintained by T3 Tools, Inc.** The T3 Code name, logos, wordmarks, and trademarks belong solely to T3 Tools, Inc. (see [TRADEMARK.md](./TRADEMARK.md)).

---

## Upstream & Open-Source Credits

### 1. T3 Code (`pingdotgg/t3code`)
- **License:** MIT License (`Copyright (c) 2026 T3 Tools Inc.`)
- **Role:** Core desktop shell, orchestration v2 runtime, multi-provider coding agent infrastructure, Git worktree/diff/PR workflows, web/mobile clients, and packaging foundation (currently synced to stable release `v0.1.13`).

### 2. `rohit3a/t3code` (`feat/bots-v1`)
- **License:** MIT License
- **Adapted components** (also attributed in individual source file headers):
  - Bot memory archive rotation & 40-run activity log patterns (`packages/shared/src/universal/memoryArchive.ts`, `apps/server/src/universal/UniversalMemoryArchive.ts`)
  - Bot handoffs & cross-mode `@mention` context patterns (`packages/shared/src/universal/botHandles.ts`, `apps/server/src/universal/UniversalHandoffs.ts`)
  - Update admission-gate drain controller (`apps/server/src/universal/UniversalUpdateDrain.ts`)
  - Static upstream catch-up compatibility gate (`scripts/universalki-compat.ts`)

### 3. Bundled Third-Party Packages
See [`third-party-licenses/`](./third-party-licenses) and `package.json` manifests across workspaces for full dependency licenses.

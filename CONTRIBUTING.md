# Contributing to UniversalKi

Thank you for your interest in contributing to **UniversalKi** — an unofficial, independent open-source fork of [T3 Code](https://github.com/pingdotgg/t3code).

## Ways to help

- **Report bugs** with your OS (Linux distro / Windows version), UniversalKi version, steps to reproduce, and any relevant error messages (please redact API keys or personal paths before pasting logs).
- **Test builds** on Linux and Windows and report regressions.
- **Submit pull requests** for bug fixes, performance improvements, Windows/Linux polish, or UniversalKi feature work.

## Development setup

1. Make sure you have **Node 26.13.1**, **pnpm 12.14.0**, and **Rust** installed.
2. Install dependencies:
   ```bash
   pnpm install --frozen-lockfile
   ```
3. Keep UniversalKi's fork seams clean so future upstream T3 Code catch-ups stay smooth:
   - Place UniversalKi-specific code under `apps/*/src/universal/` and `packages/*/src/universal/`.
   - Place UniversalKi database migrations under `apps/server/src/persistence/UniversalKiMigrations/` (never add files to upstream `Migrations/`).
   - Never hard-code `~/.t3`, `t3code://`, or `t3code.service` in UniversalKi code.
   - Never commit personal paths, machine hostnames, real API keys, or local profiles in code or test fixtures.

## Checks to run before opening a PR

```bash
# 1. Catch-up compatibility gate (protocol version, isolation, migrations, seam budget)
node scripts/universalki-compat.ts

# 2. Format & lint changed files
./node_modules/.bin/vp fmt --check
./node_modules/.bin/vp lint <changed-files>

# 3. Type-check modified workspaces
(cd apps/desktop && ../../node_modules/.bin/effect-tsgo tsrs --noEmit)
(cd apps/web && ../../node_modules/.bin/effect-tsgo tsrs --noEmit)
(cd apps/server && ../../node_modules/.bin/effect-tsgo tsrs --noEmit)

# 4. Run unit tests for touched modules
./node_modules/.bin/vp test run <test-files>
```

## License

By contributing to UniversalKi, you agree that your contributions will be licensed under the [MIT License](./LICENSE).

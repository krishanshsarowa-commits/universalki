# Security Policy

UniversalKi is an independent, unofficial open-source fork of T3 Code (`pingdotgg/t3code`).

## Reporting a Vulnerability

If you discover a security vulnerability in **UniversalKi** (for example: credential handling, sandbox escape, updater integrity, or secret redaction):

1. **Please do not open a public issue with exploit details or real credentials.**
2. Use GitHub's **Private Vulnerability Reporting** (Security Advisories) on `https://github.com/krishanshsarowa-commits/universalki/security/advisories/new` if enabled, or open a minimal issue asking for a private contact channel without disclosing exploit details.
3. If the vulnerability affects upstream **T3 Code** directly, please also follow T3 Code's security reporting instructions at `https://github.com/pingdotgg/t3code`.

## Scope notes

- UniversalKi stores user secrets locally on your machine (`~/.local/share/universalki-ucode`) and sends zero telemetry.
- Please never attach unredacted logs, `statev2.sqlite`, or API keys (`sk-`, `ak_`, `ck_`, `gho_`, etc.) to public bug reports.

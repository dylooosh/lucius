# Lucius

An open-source, self-hosted personal financial accountability assistant. MIT licensed. Partial implementation with banking, durable text replies and a shared voice conversation adapter. Full unattended financial reporting and autonomous calling are not ready.

The deterministic ledger owns financial facts; the language model helps with conversation. PostgreSQL stores transactions, questions, job leases and a delivery outbox. Text and voice share durable question state. No payments, trades, billable AI fallback or unofficial ChatGPT session access.

## Run the synthetic demonstration

Requires Node 24. Install with `npm ci --ignore-scripts`, then run `npm test` and `npm run demo`. The demo uses a local PostgreSQL engine and synthetic records. It sends no messages, makes no calls, and connects no bank accounts. Re-running it preserves answered questions.

For a full PostgreSQL instance, set `DATABASE_URL`, run `npm run migrate`, set a random `LUCIUS_ADMIN_TOKEN` of at least 32 characters, and run `npm start`. The development status endpoint binds only to 127.0.0.1:4318 and requires Bearer authentication. Do not expose it directly to the internet.

## Sign in with ChatGPT

The self-hosted design follows the official open-source SIWC route:
https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms

The `packages/siwc.mjs` protocol adapter is independently authored from the published protocol, not copied from OpenAI's noncommercial development kit. It requests Lucius's own registration and verifies identity, scopes and completed Responses inference. It accepts an injected encrypted credential store; it does not write plaintext credentials. Each installation must complete its own authorized sign-in and secure credential transfer. Do not share a refreshable session between competing hosts.

This release excludes the earlier private prototype's noncommercial SDK, credentials, personal configuration, local evidence, approval correspondence, private Git history and runtime databases. Open sourcing code does not publish the owner's financial records or make the running instance public.

## Current scope

Implemented: read-only Plaid adapter; isolated per-bank sync, atomic cursors and transaction audit; exact cents and conservative classification; coverage-aware financial facts; pre-report synchronization and report scheduling; private versioned budget confirmation; validated durable answers and routine rules; owner-only Linq ingestion with legacy/current payload support and catch-up reconciliation; job leases, outbox, status receipts and uncertain-send holds; financial prose rendered from named facts; encrypted recovery exports; and a voice bridge using the same conversation and question state as text, varied presentation and an explicit owner-requested text-to-call mode.

Remaining work includes public webhook ingress/signature handling for Plaid, prolonged messaging inactivity testing, full financial coverage and classification confirmation, structured income/obligations and richer month-end reconciliation, escalation policy and quiet-hours confirmation, complete real-device voice acceptance and an approved check-in cutover. Each deployment must pass its own provider and device gates. No production readiness claim.

See [operations](docs/operations.md) for private runtime layout, service units, backup/restore and recovery boundaries, and [voice integration](voice/README.md) for pinned upstream patches and speech dependencies. Runtime configuration, owner data, provider credentials and live test evidence are excluded from this repository.

## License

Original Lucius source is MIT licensed. Installed dependencies retain their own licenses. OpenAI service access remains governed by its applicable service terms and account limits.

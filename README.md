# Lucius

An open-source, self-hosted personal financial accountability assistant. MIT licensed. Early development: live banking, messaging, voice and unattended deployment are not ready.

The deterministic ledger owns financial facts; the language model helps with conversation. PostgreSQL stores transactions, questions, job leases and a delivery outbox. Text and voice share durable question state. No payments, trades, billable AI fallback or unofficial ChatGPT session access.

## Run the synthetic demonstration

Requires Node 24. Install with `npm ci --ignore-scripts`, then run `npm test` and `npm run demo`. The demo uses a local PostgreSQL engine and synthetic records. It sends no messages, makes no calls, and connects no bank accounts. Re-running it preserves answered questions.

For a full PostgreSQL instance, set `DATABASE_URL`, run `npm run migrate`, set a random `LUCIUS_ADMIN_TOKEN` of at least 32 characters, and run `npm start`. The development status endpoint binds only to 127.0.0.1:4318 and requires Bearer authentication. Do not expose it directly to the internet.

## Sign in with ChatGPT

The self-hosted design follows the official open-source SIWC route:
https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms

The `packages/siwc.mjs` protocol adapter is independently authored from the published protocol, not copied from OpenAI's noncommercial development kit. It requests Lucius's own registration and verifies identity, scopes and completed Responses inference. It accepts an injected encrypted credential store; it does not write plaintext credentials. UI, callback-listener wiring, OS credential storage, remote secure transfer, and process supervision still require integration before unattended use. Do not share a refreshable session between competing hosts.

This release excludes the earlier private prototype's noncommercial SDK, credentials, personal configuration, local evidence, approval correspondence, private Git history and runtime databases. Open sourcing code does not publish the owner's financial records or make the running instance public.

## Current scope

Implemented: transaction reconciliation and audit, atomic sync cursors, exact cents, posted/pending distinction, coverage-aware daily facts, previous-calendar-month facts, unique report scheduling, validated intents, shared questions, cancellation after answer/defer, expiring job leases and uncertain-delivery holds.

Still required: production banking/webhook integration; policy and threshold confirmation; complete conversational orchestration; messaging delivery and callbacks; SIP/STT/TTS and actual locked-phone testing; continuous worker, security hardening, encrypted backups and restore; remote token refresh/reboot tests. All live provider and device tests must be completed by each deployment. No production readiness claim.

## License

Original Lucius source is MIT licensed. Installed dependencies retain their own licenses. OpenAI service access remains governed by its applicable service terms and account limits.

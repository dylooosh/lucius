# Integration gates

This repository contains code and synthetic tests, not an owner's private deployment evidence. Account eligibility, credential consent, bank coverage, phone behavior and billing settings must be verified for each installation.

| Area | Implementation / validation | Remaining gate |
| --- | --- | --- |
| SIWC | Own-identity protocol adapter, nonce/PKCE/scope checks, encrypted refresh rotation and structured inference | Owner sign-in, current eligibility and one refresh-owning runtime |
| Ledger | Atomic cursor commits, pending linkage, revisions/removals, exact cents, audited intents and consent-gated liability snapshots | Institution/account inventory, ambiguous classification, optional exact schedules or owner-authorized history inference; Liabilities requires separate product consent |
| Text | Owner/chat filtering, two webhook formats, durable ingestion/reconciliation, status receipts and outbox/history | Per-installation relay-signing registration, prolonged inactivity and device acceptance |
| Conversation | Shared text/voice context, persisted answers, routine-rule revisions, deferred questions, named financial fact rendering | Broader adversarial and device acceptance, budget-confirmation device workflow |
| Reports | Local calendar keys, previous-month windows, pre-report bank checks, snapshot/outbox persistence, calculated category/purchase insights and comparisons against an issued reconciled review | Goal/cash-flow integration, device delivery acceptance and approved operational cutover |
| Voice | SIP bridge, pinned Ringback patches, explicit Norman/Joe selection, synthesis and energy endpointing | Deployment-specific two-way device tests, interruption/latency acceptance, escalation configuration |
| Recovery | Authenticated hybrid encryption, owner-held private key and documented isolated restore | Regular off-host export, recovery ownership and deployment-specific restore verification |

Run `npm test` and `python3 -m unittest discover -s voice -p 'test*.py'`. These use synthetic data and do not establish a live-provider gate. The repository does not include account credentials, actual transaction records, private configuration or voice transcripts.

Reference runtime: Node 24, PostgreSQL 16, official Linq CLI 2.8.0, pjproject 2.17 with the pinned vendor security backports and the Ringback revision in `voice/README.md`. JavaScript dependency versions are locked in `package-lock.json`. Speech build/model provenance needs review on every installation; do not silently update it during recovery.

Liabilities snapshots preserve nullable due dates, minimum payments and statement balances separately. These fields do not establish autopay or the owner's intended payment amount. Estimated owner income/rent notes remain unconfirmed. The date-ordered cash-flow calculator requires complete confirmed schedules and explicit handling of amounts already reflected in the starting balance; a later paycheck cannot erase an earlier projected shortfall. With owner-authorized history inference, an alternative account-specific estimate uses observed recurring transactions, date/amount ranges and cached balances. It remains estimated, never establishes autopay, and does not require fixed future paydays or bill amounts. Stronger call eligibility requires a deficit even under the favorable timing/amount scenario.

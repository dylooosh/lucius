# Operations

Lucius is a partial implementation. Do not enable scheduled reports or autonomous calls merely because fixture tests pass. Each deployment must verify its own providers and account coverage.

## Runtime layout

Use Node 24 and PostgreSQL 16 on the single-owner VM. Run application processes as `lucius`; use local PostgreSQL peer authentication. Install source in `/opt/lucius`, state in `/var/lib/lucius`, and root-controlled configuration in `/etc/lucius`. Keep ports 4318, 4320, 5432 and the Whisper service on loopback. SSH should be restricted to the owner's current address. The application has no OCI management identity.

Copy `deploy/owner.example.json` to `/etc/lucius/owner.json`, replace its example values privately, and grant only root and the Lucius group read access. Feature flags default off. The admin service separately requires `DATABASE_URL` and a random `LUCIUS_ADMIN_TOKEN` of at least 32 characters. Never commit runtime configuration.

Credential locations:

- `/etc/lucius/credential.key`: external encryption key, root:lucius 0640.
- `/var/lib/lucius/auth/session.enc`: Lucius's own official SIWC grant, lucius 0600.
- `/etc/lucius/plaid.json`: approved production client ID and secret, root:lucius 0640.
- `/var/lib/lucius/bank-auth/session.enc`: explicitly linked Item tokens, lucius 0600.
- `/var/lib/lucius/sip-auth/session.enc`: approved SIP credentials, lucius 0600.
- `/var/lib/lucius/.linq/config.json`: official CLI credentials, lucius 0600.

Every state directory should be 0700. SIWC refresh ownership belongs to this VM; do not run a competing refresh writer on another host. Restore old grants cautiously: rotated refresh tokens may require new owner sign-in.

## Supervision and recovery

Install the units in `deploy/systemd`. Start the private receiver before the authenticated Linq stream. The official CLI verifies relay signatures before forwarding events to the loopback receiver. Keep this endpoint private; it is not an independently verified public webhook endpoint.

The worker processes durable jobs under a PostgreSQL advisory lock. Its timer runs after each invocation completes. A separate five-minute reconciliation job recovers missed inbound messages from the fixed owner chat. Account and chat filters apply to both paths. The deduplication key is the provider message ID, regardless of webhook version.

An interrupted or uncertain send is held for reconciliation. Do not reset it to queued or blindly resend. Read provider history and compare the original message, destination and time. `sent` in the outbox means the provider returned a message identity; it does not mean delivered, read or acknowledged. Signed relay status events and the periodic history reconciler now preserve sent/delivered/read/failed evidence separately from send acceptance. Read receipts never answer a financial question. Unexpected or uncertain sends still require reconciliation; receipt handling does not blindly retry them.

`GET /status` requires admin Bearer authentication and reports queue, held jobs, provider health, Item freshness and question counts. It exposes no bank records or credentials. It remains loopback-only. Use an SSH tunnel for access; do not make this port public.

## Encrypted backups

Generate an RSA recovery key on an owner-controlled machine. Keep the private key off the VM and outside the repository. Install only its public PEM as `/etc/lucius/backup-public.pem`. `scripts/backup.sh` creates a PostgreSQL custom dump and private credential/configuration archive, then seals the combined archive using RSA-OAEP-SHA256 and AES-256-GCM. The daily timer retains approximately seven days on the VM.

Copy encrypted `.sealed` exports off the VM regularly. The on-VM timer alone does not protect against VM loss. A manually exported owner-held snapshot provides recovery only through that snapshot's date; unattended off-host replication is not implemented.

To test a restore:

1. On the owner machine, run `node scripts/backup-crypto.mjs decrypt export.sealed restore.tar recovery-key.pem` in a private directory.
2. Extract `database.dump` and `credentials.tar`. Treat both as secrets.
3. Restore `database.dump` with `pg_restore --exit-on-error --no-owner` into an isolated temporary database. Never point a running worker at the restored copy during a test.
4. Compare ledger, message and outbox counts and migration state. No provider calls or new Plaid Items are needed.
5. Drop the temporary database and remove decrypted temporary files. Keep the encrypted export and private key in owner-controlled storage.

For actual recovery, stop all old workers first, restore configuration and encrypted state with restricted ownership, restore the database, verify auth without competing refreshes, and reconcile uncertain deliveries before enabling timers. Reauthentication may be necessary. Never create replacement Plaid Items solely to test recovery.

## Speech

Ringback is pinned to `dfadf47ef5f106079cb11d48daaa4da39825e140`. Build its documented Linux dependencies on ARM, apply `voice/ringback.patch`, and install all `voice/lucius_*.py` helpers beside its `voice_agent.py`. Keep TLS certificate verification enabled. Configure the current public media address privately. Set `piperVoice` to the explicitly chosen and installed `en_US-norman-medium` or `en_US-joe-medium`; omission preserves Norman. Invalid selections fail configuration validation. There is no automatic voice replacement. Both choices use the same native-rate streaming and money-pronunciation path.

The voice bridge uses private pipes for configuration and transcripts. It runs as the dedicated runtime user. The conversation layer and question mutations are shared with text. A call test requires explicit owner readiness; `node apps/voice-call.mjs --approved-test` is an operator action for that approved test, not an autonomous retry command. Live calls remain gated separately.

## Remaining gates

Complete prolonged inactivity and live status-callback acceptance testing, real device conversation and interruption tests, verified financial account coverage and classifications, confirmed income/obligations, policy thresholds and quiet hours, richer month-end reconciliation, and an owner-approved check-in cutover. Keep existing owner automations until replacement validation and explicit transition approval.

## Database and card-payment updates

Run `npm run migrate` before installing code that reads new tables. Migrations run in version order under a database advisory lock and a transaction. Migration 002 adds `liability_snapshots` without rewriting source transactions. Normal bank sync reads Liabilities only when the existing Item reports explicit consent for that product. Add permission through Plaid Link update mode using the existing access token and `additional_consented_products`; do not exchange a new public token or create another Item for this update. Verify the installation remains on its approved free plan before enabling a new product.

Card minimum due, statement balance, and next scheduled amount are separate evidence fields. A statement does not prove autopay. Cache observations retain their observation time; stale payment amounts are excluded from current reply tokens. Provider errors remain separate from successful transaction synchronization.

Budget proposals can be inspected through authenticated `GET /budgets` on the private loopback admin service. Activate a reviewed proposal with authenticated `POST /budgets/<id>/confirm` and JSON `{"expectedVersion": <current owner version>}`. This route is unavailable to the conversation model and checks ownership and the current version before committing. A future effective date preserves the prior month’s budget. Legacy settings alone never establish a budget for an earlier month. The initial owner-confirmed allocation should be installed as a dated, confirmed budget version during deployment.

Closed-month reports support versioned material corrections when an explicit positive correction threshold is supplied to `persistReport`. The correction waits for known acceptance of the prior outbound message. Minor changes do not create another message. Bank sync can plan corrections when scheduled reports and an explicit positive materiality threshold are enabled. It permits one correction job per closed month per local day, rechecks materiality before AI wording, and preserves earlier report versions. The deployed owner configuration keeps this feature gated. Month-end scheduling allows catch-up during the first three local days, retaining one unique period key.

Bank sync brackets ingestion with versioned provider state. Shared financial contexts reject owner or source changes during construction; reports and replies validate the version again before queuing delivery. Text worker job and delivery filters keep scheduled reports queued when that feature is disabled. The optional one-time inactivity probe requires recorded owner approval, refreshes inbound history first, waits for 24 hours without text activity, and expires rather than sending indefinitely.

## Calls requested through Messages

`ownerRequestedCalls` is a separate opt-in from automatic `liveCalls`. With this mode enabled, direct owner texts such as Call me or Call me instead of texting enter a durable `requested_call` job. The dedicated requested-call timer runs independently of the text worker. Requests from the fixed authenticated owner chat are checked again before dialing the existing allowlisted SIP destination. Vague, quoted, negated and deferred requests do not initiate an immediate call. Repeated pending requests coalesce; a request older than five minutes is held. Dispatch is checkpointed before starting, so a crash or uncertain outcome does not automatically redial. Cancel the call and Never mind cancel a pending request; an active requested call also watches that cancellation state. This feature does not enable proactive event calls.

ChatGPT generates normal greetings, replies, transitions, clarifications and goodbyes. The controller does not append wrap-up questions or terminate after a turn count, a missing question mark or microphone silence. Only a current explicit owner sign-off authorizes a normal hang-up; model end flags cannot grant that permission. An active requested call renews its job lease and has no fixed duration cutoff. Physical hang-up, owner cancellation and transport/process failure remain termination paths. After a committed change, GPT reads the new owner version before the queued voice acknowledgement is replaced. Financial facts and mutations retain backend validation. Audio-only operator tests retain their explicitly approved comparison script.

The conversation worker removes agent-created speech scratch directories left over for more than an hour after a crash. Normal call cleanup still removes its directory immediately. Current sessions and unrelated directories are excluded; cleanup errors are recorded in private health without stopping text processing.

`streamSpeech` is independently gated. Enable it only after the native localhost media checks pass; disabling it selects the full-wave playback path for the next call. This does not enable automatic calls. Current explicit sign-off rules and the one-second end-of-speech wait are unchanged. Native inference may finish after SIP hang-up; process cleanup allows graceful exit, then bounds an unresponsive worker with termination signals. Interrupted assistant replies are annotated in history rather than treated as fully heard.

Voice context uses a small social packet for requested greetings, recognition clarifications and explicit sign-offs. Obvious read-only budget, allocation, balance and due-date questions retain canonical financial facts without unrelated transaction/question queues. Transaction details, reconciliation, ambiguous requests and post-commit replies retain the full context. Context preparation, first model text, complete generation and first speech audio have separate numeric timing fields.

Period insights rank net posted categories and the largest eligible purchases from the same contributing transaction IDs as the spending snapshot. Pending entries, removed charges, transfers and other excluded purposes do not enter those rankings. Unresolved classification or coverage keeps the report provisional and withholds finalized amount references. Budget variance and calendar pace deviation are separate calculated values; a budget surplus does not establish money available to transfer.

Closed-month comparisons use a reconciled prior-month review whose outbound delivery was accepted. The comparison includes that review's version and as-of time, and is explicitly a comparison against the previously issued review rather than a fresh calculation of the earlier month. Missing, provisional, unsent, nonadjacent, open-period or differing refund-policy baselines cannot produce trend amounts. Material category changes can require a correction even if total spending is unchanged. Correction delivery still requires the configured positive materiality threshold and scheduled-report gate.

GPT writes text replies as an array of bubbles and chooses the wording, natural paragraph breaks and reply length. There is no character-count target or forced bubble count. Related thoughts and questions stay together. Month-end reviews and corrections may use one or two longer, thoughtful bubbles. There is no fixed alert script, character-based splitting or automatic rewriting.

Each text bubble is an individual provider message, sent sequentially with its own durable checkpoint and conversation-history record. A crash at a known boundary can resume only the unsent bubbles. An unknown in-flight outcome holds the rest of the sequence for reconciliation; it never blindly resends the accepted first bubble. The report's parent outbox entry becomes sent only after every bubble has a known provider identity. This uses ordinary individual sends as required by Linq's documented restriction on consecutive text parts in one API message.

Lucius’s conversational style is a seasoned personal accountant speaking to a longtime client: conversational, composed, a little dry, calm and quietly firm. Precise wording and the financial facts carry concern without theatrical urgency or repetitive source disclaimers. GPT chooses context-appropriate greetings and wording; the guide contains no fixed alert text or personal financial examples.

Alert openings lead with the requested check, then introduce the specific payments and dates without assuming recognition or shared context. Observational wording leaves room for correction without boilerplate disclaimers. A confirmation request does not establish authorization, fraud or a cash-flow emergency. These are generation guidelines, not a prescribed opening sentence.

Reconciled daily drafts must reference posted spending, the budget, remaining budget, calendar progress and budget consumption (when the budget is positive). Missing required facts hold the draft instead of delivering a generic quiet-day message. Incomplete reconciliation withholds final totals and pacing. The model still chooses the complete wording and natural paragraph breaks; there is no prescribed report sentence.

Daily context compares against the last sent comparable daily snapshot in the same month and budget/refund policy. It includes exact spending and pace-deviation changes and a fingerprint of the contributing charges. No new spending can improve calendar pacing as another day passes. Continuing concerns that have not worsened get brief context rather than a repeated warning, while new risks remain independently important. A zero net spending change cannot hide revised or offsetting purchases, and an unchanged feed cannot establish a quiet day without a newer provider update.

## Payment-review policy

`alertPolicy` is private owner configuration, separately disabled until cutover. It requires distinct integer-cent text/call thresholds with strict greater-than comparison, Pacific quiet hours with no bypass, exclusion kinds, and an activation timestamp. Historical baseline entries and entries first observed before activation cannot flood the queue. Clearly categorized car and credit-card repayments are excluded from purchase alerts even while their accounting questions remain unresolved; repayment intent follows [Plaid's personal-finance taxonomy](https://plaid.com/docs/transactions/pfc-migration/). A payment's size alone establishes a review, never fraud or critical risk.

Successful sync queues stable `event_text` and `event_call` jobs against one shared question. Current coverage, the canonical payment, exact routine rules, acknowledgement, deferral, opt-out and quiet hours are checked before each outbound bubble and immediately before dialing. Source outages and overnight holds defer work without consuming send attempts. Owner-confirmed exclusions withdraw pending reviews immediately. Bank revisions cancel stale unsent drafts; accepted messages and completed calls are never replayed because a source entry changed. Delivery already in flight cannot be recalled.

Automatic calls additionally require `liveCalls`, a positive private `callCap`, and nonnegative `callCooldownMs`. Reservations are serialized under the owner database lock, count by Pacific date, and consume capacity even if the outcome is uncertain. One event never automatically redials. An inbound text awaiting processing blocks dialing so its answer or cancellation can be committed first. Connected conversations retain the normal explicit-sign-off rule; settling a question on another channel does not itself authorize hanging up.

GPT writes alert prose and its natural confirmation question; structured output binds it to the owned question and current amount, merchant and date references. Ordinary text conversations also allow natural follow-ups and reasoned disagreement without inventing a scheduled follow-up or financial mutation. Persisted question IDs remain explicit and owned. Private `spendingFeedbackPolicy` controls how candidly Lucius critiques individual purchases, small ordinary indulgences, vices and cumulative spending. That style policy never changes alert thresholds or call eligibility.

## Confirmed cash-flow context

Conversation and report context calculate checking-account projections independently. `cashFlowCoverage` requires explicit owner confirmation of the covered account IDs and date range, with a source message and confirmation timestamp. Dated income and obligation records require the exact account, amount, confirmation provenance, and a boolean `includedInBalance` decision tied to the exact `balanceSnapshotId`. A changed balance basis invalidates that inclusion decision instead of silently subtracting a payment twice. Card statements and approximate income notes never become scheduled movements automatically.

Only a fresh, timestamped USD available balance can establish a projection basis; current balance is never a fallback, and an ingestion timestamp does not replace a missing provider balance timestamp. The output retains its cached-balance basis and horizon. It reports the lowest balance and date, with same-day debits ordered before income. Funds in another account and a later paycheck cannot conceal an earlier shortfall. Missing inputs withhold forecast amount references while preserving ordinary conversation. Positive projections omit unscheduled future spending and do not establish disposable income, a safe transfer, or permission to make a payment. Current forecast context is read-only; uncertain projections cannot trigger an automatic warning.

## Final launch gate: general reminders

One-off reminders use owned durable jobs and the shared text outbox. Creation requires an unambiguous future timestamp with an offset, confirmed time, and owner-supplied reminder content. Quiet hours shift delivery to the next allowed Pacific boundary; the acknowledgement states that actual time. Restart/replay cannot create a second accepted delivery. Cancellation withdraws queued delivery; an accepted or in-flight message cannot be recalled. Recurrence is not yet supported. Both the private runtime `remindersEnabled` flag and owner database setting must be enabled for live use; keep them disabled until the financial alert/call gates pass and the final reminder creation, restart, delivery and cancellation device checks complete. Reminder content is an owner request, never bank-verified evidence or authority to execute a financial action.

Voice errors preserve only bounded internal codes and sanitized provider statuses. Physical disconnect during a pending reply is a normal call end, not a model outage, and must not trigger another spoken error after hang-up. A connected call alone does not pass conversation acceptance.

## Authorized automatic financial launch

A private `launchCoordinator` grant can authorize financial cutover after the conversation acceptance check. The existing worker evaluates the delivered/read receipt of the approved inactivity probe and current account/source coverage; send acceptance alone cannot activate anything. The owner database row serializes activation, which is bound to the grant's authorization ID and audited. Runtime configuration enables financial alerts/calls and, when explicitly included in the grant, scheduled reports only after this matching activation. Activation time is the new-payment watermark; prior observations do not become an alert backlog. Reminders retain their separate disabled flag and final acceptance gate.

Revoke the private grant (`ownerApproved: false`) to return to the base configuration flags. Call opt-out and work-day pauses remain enforced after activation. Probe generation uses GPT, rechecks inactivity before queueing and immediately before sending, and retries unavailable generation only until the approved probe expires. It never uses the legacy test fixture text as a live personality fallback. New text activity postpones the required quiet period. No existing external schedules are silently removed by this coordinator.

The private grant may also authorize `finalReminderAcceptance`. It runs only after financial activation. The operator-labelled fixture uses the real natural-language planner to create a delivery reminder, create a cancellation target, and cancel that exact owned target. Each stage and generated ID commits atomically before the next worker invocation. The delivery checkpoint records its worker identity; a distinct worker plus an actual delivered/read receipt establishes restart continuity. Cancellation must remain effective past its due time, with no accepted or uncertain outbound message. Only this evidence sets the matching reminder acceptance record to passed and enables general reminders. Ordinary reminder requests remain unavailable during the test. One labelled test message may reach the owner; the cancellation target is not permitted through the transport guard while acceptance is pending. Validation/inference retries are bounded, failures are visible in provider health, and failed or expired acceptance cannot enable the feature.

## Owner-confirmed cash-flow schedules

Text and voice support `save_cash_flow`, `delete_cash_flow` and `confirm_cash_flow_coverage`. Entries require exact cents, a valid date, explicit confirmation, and an owned present checking account. Approximate payday notes remain estimates. Corrections use the existing owned entry ID; identical new date/account/amount entries are rejected as possible duplicates. Each revision and deletion retains its prior value and source message in the audit log. Any entry change invalidates whole-horizon coverage confirmation.

Balance inclusion may remain explicitly unknown. When confirmed, it must bind to the current owned balance snapshot; an arbitrary or stale basis is rejected. A saved schedule is only a cash-flow planning record and cannot schedule a bank payment. Confirmation of coverage must explicitly cover the listed accounts and whole date range; saving one paycheck never establishes all future income or obligations.

`confirm_available_balance` records an exact owner-confirmed available balance with an explicit as-of timestamp and source message. It retains `providerUpdatedAt: null`; owner confirmation is never represented as a bank retrieval. Forecasts label this basis as owner-confirmed and still apply freshness and coverage checks. `confirm_cash_flow_basis` binds explicitly selected owned entries to the latest snapshot for their checking account, preserving the original schedule dates/amounts and recording inclusion provenance. Unknown inclusion remains unknown; future due dates alone are not evidence that a hold is absent.

Confirmed account-specific projections can also generate `cash_flow_shortfall` events. Only a reliable negative low point within the next seven calendar days (configurable as `cashFlowLookaheadDays`, 1–31) is eligible. Hypothetical transfers and unconfirmed schedules cannot create an event. Any eligible shortfall can produce a text; a call additionally requires a magnitude strictly above the configured call threshold, with the same daily reservation cap, cooldown, quiet hours and opt-out/work-day controls as purchase alerts. Rent and debt exclusions concern purchase/spending reviews, not whether a confirmed bill reduces a checking account's available funds.

These alerts introduce the dated conditional shortfall and account, never a new purchase or an actual overdraft. Current source and forecast eligibility are rechecked before every send/dial. A resolved or superseded deadline withdraws the old question and pending actions. Revised untouched drafts can be regenerated, while accepted or uncertain messages and calls are not replayed. Financial schedule mutations atomically enqueue reconciliation, so both voice and text changes are observed without depending on another bank poll. Bank sync also reconciles projections; stale owner versions queue another check instead of falsely reporting a bank-sync failure.

Hypothetical transfer questions use the read-only `simulate_cash_flow` path. The backend recalculates the account-specific timeline within the confirmed horizon, then supplies named scenario references to a second response-generation pass. No transfer, obligation, alert or scheduler job is created. Missing certainty withholds scenario balances. Later income cannot hide a negative earlier low point. The reply must keep the result conditional and cannot propose a state mutation during the scenario-result pass.

Transaction context also carries durable owner explanations linked to their original annotation messages. This survives the bounded recent chat history. Individual observed transaction amount references remain available when reconciliation is incomplete, but cannot be presented as a finalized spending total.

Explicit transaction category corrections are separate versioned overrides, not edits to original bank records. The same transaction can be recategorized or its override revoked, with revision history preserved. Purpose and category are distinct: a groceries explanation can update both spending eligibility and the groceries breakdown, while rent/transfers/debt exclusions still govern consumption. Unknown or ambiguous purposes cannot be silently resolved by a category label.

Pre-commit conversational wording is discarded for state-changing intents; only a successful backend commit can produce its acknowledgement. The completion-claim guard distinguishes scheduled-payment discussion, negated actions, and conditional reasoning from claims of completed updates. Agent claims to pay, transfer, freeze or trade remain disallowed. First-person identity answers such as “I'm Lucius” are allowed without allowing third-person self-narration.

Text answers, transaction notes, alert acknowledgements and confirmed cash-flow changes receive GPT wording from the newly committed ledger version. This pass can answer naturally or ask for missing details, but cannot make a second change. A concurrent version change prevents replacing the original receipt; inference or validation failure preserves the truthful durable receipt. Budget proposals and operational reminder/call controls retain their precise confirmation receipts. Recognizing multiple clearly identified alerts can acknowledge all their owned event IDs atomically; recognizing an ambiguous transfer never invents its spending purpose.

A worker encountering an owner-version change or database serialization/deadlock conflict releases only its matching active lease for a 30-second retry without consuming an attempt. Completed jobs and replacement leases are untouched. This prevents bank-refresh races from delaying a reply until lease expiry. Other failures retain their normal error behavior. Logs expose bounded internal categories and selected HTTP status classes; arbitrary provider bodies and error strings are discarded.

An owner-authorized earlier launch can explicitly set the private grant's `deliveryAcceptance` to `verified_device_delivery`, `inactivityTestDeferred` to true, and `deliveryEvidenceKey` to an actual owned text outbox key. The coordinator still requires that message's delivered/read receipt, conversation acceptance and current bank coverage; send acceptance is insufficient. Activation audits the selected evidence and records that idle-thread delivery remains unverified. Default installations still wait for the inactivity test. Deferring it does not mark that test passed or enable reminders before their separate acceptance.


When the owner enables `cashFlowInference`, variable income and bills are learned locally from posted checking-account history. The engine groups repeated cash movements, detects supported weekly, roughly fortnightly, semimonthly or monthly timing, and retains observed amount ranges, date windows and transaction evidence. Incoming transfers/refunds cannot become salary, and repeated shopping is not automatically a recurring bill. Obsolete patterns expire; pending matches suppress double counting against available balance. Confirmed schedules retain priority. Inferences never write confirmed income, obligations or original bank data.

Estimated timelines use cached available balance when supplied; current balance is an explicitly weaker fallback with a pending-debit uncertainty allowance. Projections expose central, adverse and favorable scenarios rather than claiming a guaranteed payment date or amount. Positive projections exclude unseen bills and future discretionary spending. Conditional adverse-scenario shortfalls can generate texts. Estimated-shortfall calls additionally require strong observed patterns, an available-balance basis and a deficit in the favorable scenario, alongside existing caps, quiet hours and opt-out/work pauses. Text and voice can discuss these estimates without demanding fixed future dates. Hypothetical transfers recalculate these timelines read-only and retain estimated status.

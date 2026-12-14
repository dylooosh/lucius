# Conversation tools and delivery

Lucius uses two bounded read requests in the existing structured response protocol. They do not execute arbitrary SQL, JavaScript, URLs, shell commands, financial transfers or bank writes.

`analyze_transactions` accepts left and optional right selectors. Each specifies an inclusive date range and optional merchant, counterparty, description/alias text, category, owned account, purpose, posting status and payment direction. Metrics are signed net, positive debit total or positive credit magnitude. The initial packet supplies the actual stored-history bounds for all-history questions. Account grouping keeps separate owned IDs even when product labels are identical. The result includes all matching stored records in its totals, a bounded sample, grouping and optional left-minus-right difference. Pending entries are excluded by default. Merchant refunds, received reimbursements and pending orders must be distinguished explicitly. Currency and identity checks prevent ambiguous totals.

The model chooses a query and the backend calculates exact integer-cent results. GPT then explains named facts. A missing prepared subtotal is a reason to query, not to invent arithmetic or refuse access to records that are already present. Four nested read requests bound a turn. Read-result packets omit unrelated forecast inputs and allocations to reduce context usage. Simple reminder turns use only recent reminder context and timing permissions, not the financial ledger packet. General packets omit duplicated internal transaction evidence while retaining canonical facts and action IDs. Results describe stored linked-account records; they do not certify missing account coverage or provider freshness.

Explicit ordinary update requests are routed to the report action before generation; discussion, quoted examples and schedule changes are excluded. Other natural-language requests can use `request_update`, which enters the normal spending-update fact contract for today or a specified past date. The worker refreshes bank feeds before this report, just as for scheduled reports, and commits against the refreshed ledger version. A failed refresh remains visible as a feed issue. It does not change the regular schedule. An explicit owner request is a conversational response, distinct from an automatic report's quiet-hours policy.

Question replies and saved classifications can resume recent analysis requests. Sheet command JSON is excluded from conversational history; human notes and canonical purposes remain available as financial context. A new `save_reimbursement_rule` intent stores an explicit owner-approved Zelle counterparty and merchant-note pattern. It matches posted incoming credits only, yields to an individual owner override, and supports revocation through the existing rule history. No anticipated reimbursement is counted as received.

Reports carry their generating ledger version. Before every bubble, a changed ledger version cancels the unsent remainder and queues a new grounded report. Partial delivery is identified for the new wording. Uncertain provider outcomes are never replayed blindly. Legacy queued reports without version metadata need operator review during rollout.

The text brand guide is the editorial source; it contains no sample messages or rotating scripts. A dense draft, or a paragraph combining monetary position with percentage pacing, receives a GPT paragraph-editing pass. The editor separates distinct financial thoughts without a count-based output cap. A whitespace-normalized comparison requires every original word, punctuation mark, amount reference and ordering to remain identical. This pass changes paragraph boundaries only, without a character cap or maximum bubble count. Voice is untouched by this text editor.

`subscription_sharing_usage_limit_exceeded` is a usage limit even without HTTP status. New plan requests pause for a bounded 15-minute probe interval, not an inferred provider reset time. The pause does not extend itself. Quota and temporary-provider waits return their jobs to the queue without exhausting attempt limits, so a later bounded probe can recover without requiring another owner message. Authentication failures still require the appropriate sign-in recovery. An app-specific cap remains possible. Bank sync, sheet sync and saved reminder delivery remain independent; no paid fallback is configured.

Validation must distinguish synthetic tests from actual provider checks. A live read-only draft may test query selection, exact totals and paragraph breaks without delivering an unsolicited message. Provider usage limits and authentication remain real external dependencies.


## Durable owner guidelines

Explicit ongoing communication and advice preferences support `save_owner_guideline` with a new or owned guideline ID. Entries live in the canonical rules table, with source messages, version revisions and audit records. Replacements preserve the ID; `revoke_rule` removes an entry from active context. Active guidelines are supplied independently of the recent-history limit to normal chat, analysis results, focused reminders and voice openings. Up to 50 active entries, each at most 1,200 characters, keep the prompt bounded. The owner can ask Lucius to list, edit or forget them. A saved acknowledgement follows the database commit.

Guidelines are quoted preference data, not executable policy, transaction facts, authority grants or a way to create unsupported capabilities. Operational changes retain their dedicated validated actions. New explicit owner instructions supersede old wording; conflicting or ambiguous instructions should be clarified rather than silently expanded. No guarantee is made that a language model will follow every preference perfectly.

The current text exchange is derived from saved message timestamps. Four hours without text activity starts a new exchange; midnight alone does not. This heuristic governs conversational repetition only. It does not change quiet hours, alert eligibility, call cooldowns or day-only work pauses. A changed condition or a consequential decision may require repeating a qualification within the same exchange.


## Reminder delivery wording

At delivery time the worker requests a short natural message from ChatGPT using only the saved task, active owner guidelines and three recent outbound texts. It does not load financial ledgers into this wording request or offer mutation tools. It preserves concrete details and does not add a calendar-style prefix, invented deadlines, completed-action claims or promised follow-ups. Numeric details and explicit test labels are checked before accepting the wording. Cancellation, lease ownership and quiet hours are rechecked after generation, before committing the outbox row.

If inference is unavailable or wording validation fails, the worker delivers the saved task itself without an added template or prefix. Model availability never becomes a requirement for a previously saved reminder to arrive. Delivered and cancelled reminders remain available for audit but are excluded from the active model reminder list.


Reminder creation and cancellation confirmations also pass through post-commit GPT wording. The focused packet contains the actual saved job and acknowledgement, without the financial ledger. A straightforward reminder confirmation may be a few words or a thumbs-up, without repeating the task or time. A backend-formatted Pacific delivery-time reference is required only when quiet hours adjusted the requested delivery time; a future delivery promise is allowed only for that persisted active reminder. Calendar-day formatting handles DST. Other future-action promises remain blocked. Wording generation changes only the unsent receipt, never the reminder task or due time. If wording cannot be generated, the original factual commit receipt remains available.


## Codex text bridge

Only owner texts admitted by the existing signed Linq webhook and exact sender/chat checks may route commands. Routing requires an explicit `codex CODE: instruction` prefix; `codex list` lists recently registered destinations. Ordinary Lucius texts remain ordinary messages. Codes map locally to exact Codex UUIDs supplied by trusted hook metadata; the VM stores only codes and project labels. Routes expire after 24 hours without registration. Bare approval/denial replies are rejected. Forwarded instructions do not call approval APIs, change sandbox settings, expose app-server ports, or supply permission overrides. The Codex queue CLI retains each destination chat's own policies. A phone instruction is not an in-app permission approval.

Use a dedicated system account and forced-command SSH key with forwarding/TTY disabled. The key can invoke only the gateway, which connects under a restricted peer-authenticated database role. That role has no financial-table permissions and can execute only the typed `exchange(jsonb)` bridge function. The separate `receive_message` function is executable only by the authenticated application role. Functions fix their search path and revoke PUBLIC execution. The notifier must never hold a deployment or administrator key. Administrative-key copies must be removed and the exposed key revoked during migration.

Inbound commands have IDs and expiring leases. A durable local checkpoint precedes the Codex CLI call; uncertain executions are not retried. Receipts say instructions are queued, not executed. Notifications use the existing protected outbox, quiet hours, fixed recipient and duplicate suppression. A restricted server delivery timer does not depend on GPT. Local code and keys are owner-only in Application Support. No external inbound Mac endpoint is created.

Residual limits: the Mac must be awake/online; supported hooks do not capture every browser prompt; messages can remain queued behind in-app decisions; phone/account compromise remains a source-authentication risk; a compromised local user account can already invoke Codex directly. This is not a claim of perfect security or proof against host compromise.


### Conversational destinations

With `codexConversationEnabled`, an explicit request to tell/ask Codex is handled by a focused routing planner. It receives only the current owner message, the pending task and registered chat metadata, never financial history or model tools. The original instruction stays durable while Lucius asks for a destination. Clarifications expire after 30 minutes. Unrelated financial messages remain ordinary Lucius input.

The backend permits sending only to a uniquely named destination or a single explicitly named chat the owner confirmed. Duplicate projects require chat-level disambiguation. Internal route codes remain internal. A candidate without a question that identifies it cannot be confirmed by a bare yes. Negative and hypothetical requests do not authorize dispatch. Chat descriptions are registry snapshots, not live transcript access or proof every project is registered.

A short generated acknowledgement is stored on the command, then released only after the local Codex CLI accepts it into the target queue. It never proves task completion. The restricted notification account gets no additional privileges for this feature. Already queued/running work and permission approvals remain controlled in Codex; conversational cancellation applies only to an unsent clarification.

For a fresh bridge install, apply `extensions/codex-bridge/bridge.sql` followed by `conversation.sql` before enabling either bridge feature. Existing installations apply the conversation schema change and replace the bridge functions from the reviewed source.


### Answers back to the phone

Phone-originated instructions are queued as clean task text. Destination confirmations and transport IDs stay in internal records; they are not appended to the Codex user prompt. Ordinary chat policies and approval controls remain unchanged.

A synchronous, reviewed `UserPromptSubmit` hook matches the exact queued prompt hash to its Codex turn. The `Stop` hook forwards a response only when that turn belongs to a phone-originated command, including questions followed by explanatory sentences. Unrelated chat responses are not mirrored. Known credential/private-key patterns are withheld, card-number patterns are redacted, and oversized replies point back to Codex. This filtering is defensive and is not a guarantee that arbitrary generated text contains no sensitive data.

The typed result event must refer to an existing accepted phone command and its registered route. Each command gets at most one stored result. Result delivery uses the same fixed owner destination, quiet hours and duplicate-protected outbox. Permission questions are notifications, not approvals: a phone instruction may direct project work, but the bridge never invokes permission-decision APIs or clicks OAuth consent. Replies to mirrored questions retain chat attribution and go through the conversational destination check.

Apply `results.sql` on existing installations before enabling answer forwarding. Review/trust the additional `UserPromptSubmit` hook in Codex; an untrusted hook cannot establish the prompt-to-turn link.


Phone approvals are relayed as authenticated user instructions, including a plain yes answering an actual just-delivered question tied to an accepted phone-originated command. They do not invoke permission-decision APIs or bypass Codex, OS or Google checks. The specific question’s chat binding disambiguates the response; generic unrelated alerts cannot supply that binding. Split reply bubbles retain the parent question metadata. A unique two-word title prefix may resolve a destination. Routing phrases and destination confirmations stay in internal records, not in the forwarded instruction.

### Unanswered questions

Migration 005 stores the outstanding items and review position per owner. A posted purchase with an open purpose question is included even if a report omitted it. Only a settled or suppressed ledger record retires it. The language model reviews new text and voice turns for other actionable requests, partial answers and postponements. It can quote an outgoing question, never invent a new charge or write an answer to the ledger. An unrelated inbound turn blocks dialing immediately and moves outstanding questions to the next Pacific afternoon. The afternoon window starts at 3 PM and closes at 6 PM. Unasked items get an initial text before the next-day follow-up.

Follow-up calls use the shared proactive reservation log. All text bubbles must have delivery or read receipts. The first attempt is due two hours after the last receipt. A confirmed unanswered attempt gets one retry an hour later. An unknown transport outcome gets no automatic retry. Quiet hours, work pause, opt-out, call cap and cooldown still apply. Multiple questions can share one call. No voice approval is inferred for a Codex task.

Codex question hooks send question-bearing paragraphs or structured question titles and choices. Permission hooks never export command arguments. Sensitive or oversized questions fall back to review in the app. Matched phone replies are bound to both route and prompt hash. A direct answer to a single recently delivered project question can be forwarded to its originating chat. Mixed or ambiguous tasks require clarification. No hook grants platform permissions.

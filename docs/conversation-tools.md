# Conversation tools and delivery

Lucius uses two bounded read requests in the existing structured response protocol. They do not execute arbitrary SQL, JavaScript, URLs, shell commands, financial transfers or bank writes.

`analyze_transactions` accepts left and optional right selectors. Each specifies an inclusive date range and optional merchant, counterparty, description/alias text, category, owned account, purpose, posting status and payment direction. Metrics are signed net, positive debit total or positive credit magnitude. The result includes all matching stored records in its totals, a bounded sample, grouping and optional left-minus-right difference. Pending entries are excluded by default. Merchant refunds, received reimbursements and pending orders must be distinguished explicitly. Currency and identity checks prevent ambiguous totals.

The model chooses a query and the backend calculates exact integer-cent results. GPT then explains named facts. A missing prepared subtotal is a reason to query, not to invent arithmetic or refuse access to records that are already present. Four nested read requests bound a turn. Read-result packets omit unrelated forecast inputs and allocations to reduce context usage. Results describe stored linked-account records; they do not certify missing account coverage or provider freshness.

`request_update` enters the normal spending-update fact contract for today or a specified past date. The worker refreshes bank feeds before this report, just as for scheduled reports, and commits against the refreshed ledger version. A failed refresh remains visible as a feed issue. It does not change the regular schedule. An explicit owner request is a conversational response, distinct from an automatic report's quiet-hours policy.

Question replies and saved classifications can resume recent analysis requests. Sheet command JSON is excluded from conversational history; human notes and canonical purposes remain available as financial context. A new `save_reimbursement_rule` intent stores an explicit owner-approved Zelle counterparty and merchant-note pattern. It matches posted incoming credits only, yields to an individual owner override, and supports revocation through the existing rule history. No anticipated reimbursement is counted as received.

Reports carry their generating ledger version. Before every bubble, a changed ledger version cancels the unsent remainder and queues a new grounded report. Partial delivery is identified for the new wording. Uncertain provider outcomes are never replayed blindly. Legacy queued reports without version metadata need operator review during rollout.

The text brand guide is the editorial source; it contains no sample messages or rotating scripts. A dense draft receives a GPT paragraph-editing pass. A whitespace-normalized comparison requires every original word, punctuation mark, amount reference and ordering to remain identical. This pass changes paragraph boundaries only, without a character cap or maximum bubble count. Voice is untouched by this text editor.

`subscription_sharing_usage_limit_exceeded` is a usage limit even without HTTP status. New plan requests pause for a bounded 15-minute probe interval, not an inferred provider reset time. The pause does not extend itself. An app-specific cap remains possible. Bank sync, sheet sync and saved reminder delivery remain independent; no paid fallback is configured.

Validation must distinguish synthetic tests from actual provider checks. A live read-only draft may test query selection, exact totals and paragraph breaks without delivering an unsolicited message. Provider usage limits and authentication remain real external dependencies.

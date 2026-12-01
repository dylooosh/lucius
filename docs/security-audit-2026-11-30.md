# Lucius security and reliability audit — November 30, 2026

The application and VM hardening changes are deployed. Source, dependency, encrypted recovery, patched-kernel restart and read-only Oracle console checks passed as documented below. This is a dated engineering audit, not a certification or a claim that unknown vulnerabilities cannot exist.

The owner requested no calls during this work. A root-controlled maintenance hold disables both proactive and owner-requested calls after ordinary launch grants are applied. The call timer is disabled, systemd refuses the call service, and the diagnostic flag cannot bypass the entrypoint hold. Text, reporting and reminders retain their normal settings. No owner call or synthetic outbound audit text was initiated.

## Scope and evidence

Reviewed the host, listeners, metadata interface, SSH, service privileges, credentials and refresh handling, database roles, authenticated messaging and history recovery, ledger mutations, inference and forecasts, alerts, reports, reminders, speech adapters, dependencies and encrypted recovery. Public source contains synthetic fixtures only. Private account records, credentials, transcripts, deployment addresses and settings are excluded from this report and repository.

Evidence distinguishes source tests from live checks. Synthetic model tests exercised the actual configured provider against an isolated database; they did not send messages or make calls. Native speech tests used generated PCM, no microphone, no SIP account and an isolated network. These establish implementation behavior, not phone quality after an SDK upgrade.

## Security findings and fixes

Severity reflects the observed single-owner deployment and prerequisite access, rather than copying the highest severity of every upstream advisory.

| ID | Severity | Finding | Deployed correction and evidence |
| --- | --- | --- | --- |
| SEC-01 | High | The local message receiver accepted forwarded requests without verifying their signatures. A process able to reach the listener could impersonate an inbound event. | Verify the original bytes, session subscription, HMAC and timestamp before ingestion. Encrypt per-session relay signing material; never log it. Live signed no-op returned 204; unsigned request returned 401. Unicode, deduplication and freshness tests passed. |
| SEC-02 | High | Native SIP dependencies were behind the current vendor security release, including affected receive/parsing paths. | Install official PJSIP 2.18 at pinned commit `bd4a7189d83d94237b6f42f3b8274664dbe6ff94`; replace the limited backport bundle. Runtime artifacts are root-owned. All 88 published advisory records were checked for version applicability; none listed 2.18 as affected at review time. This does not cover unpublished defects. |
| SEC-03 | High | The speech recognizer shared the financial runtime identity and could read its credentials. | Separate no-login recognition user and public model/binary directory, loopback-only network policy and inaccessible credential stores. Health and generated-silence inference returned 200; credential access was denied. The SIP/Piper child still shares the finance UID; see remaining limitations. |
| SEC-04 | Medium | The runtime owned its tables, allowing destructive schema changes and rewriting audit history after compromise. | Move ownership to an ungranted no-login role. Runtime gets reviewed table privileges, append/read access to history and deletion only on required schedule tables. Eight prohibited operations were denied; normal ledger writes and schedule deletion passed in an isolated database. Root-only migrations apply schema and grants together. |
| SEC-05 | Medium | Unprivileged processes could reach Oracle's administrative metadata HTTP endpoint. | A persistent root-controlled firewall rule blocks non-root metadata HTTP while preserving link-local DNS, NTP and storage traffic. Metadata v1 is disabled. This is host containment; it does not establish which cloud IAM permissions exist. |
| SEC-06 | Medium | Speech tooling lived below an app-writable parent, weakening the integrity of privileged maintenance. | Move verified public artifacts to a canonical root-owned prefix. Maintain only an unprivileged compatibility link; privileged operations use the canonical path. Retain old native artifacts in root-only rollback storage. |
| SEC-07 | Medium | SIP configuration created an unused plaintext UDP transport and did not require secure signaling for SRTP. | TLS-only signaling with server certificate verification, mandatory SRTP and secure-signaling requirement. Native installed-library configuration and playback tests passed without registering or dialing. |
| SEC-08 | Medium | Dependencies included known security issues, and the database/kernel needed updates. | Upgrade PostgreSQL to 16.16 from the signed official repository, patch the official Linq CLI's transitive dependency using locked overrides, update Python packaging and install the patched kernel. Preserve upstream application identity and versions; no paid fallback. |
| SEC-09 | Low | SSH allowed unnecessary root-key login and forwarding features. | Disable root login, passwords, keyboard-interactive authentication, X11 and agent forwarding. Preserve local forwarding for private administration. Configuration and fresh SSH access verified. |
| SEC-10 | Low | Credential rotation durability, HTTP boundaries and scratch retention needed tighter handling. | Sync rotated credential files and their directory; bound request size, UTF-8 parsing and timeouts; reject speech-client redirects/proxies; honor active scratch locks and expire abandoned audio. Regression tests cover these boundaries. |

The vendor describes PJSIP 2.18 as fixing 49 security issues. The exact release and source commit, configuration and licensing are retained in the speech manifest. G.722.1 and video are disabled in this voice-only build. [Official PJSIP release](https://github.com/pjsip/pjproject/releases/tag/2.18), [vendor advisories](https://github.com/pjsip/pjproject/security/advisories).

PostgreSQL stays on the existing major version. The upgrade review checked the vendor's conditional index-rebuild notes against the installed schema. [PostgreSQL 16.16 release notes](https://www.postgresql.org/docs/release/16.16/), [official Ubuntu repository instructions](https://www.postgresql.org/download/linux/ubuntu/).

## Cloud and reboot verification

After the owner completed Oracle authentication, the console review confirmed:

- The instance uses the intended A1 shape in its home region, metadata v2 only, encrypted volume transport and an encrypted Always Free boot volume. The disk uses balanced performance, with performance auto-tuning and cross-region replication disabled; no extra block volume is attached.
- The attached security list permits SSH from the saved owner address only, plus the expected ICMP error rules. No database, admin or webhook port is exposed. No additional network security group is attached. Outbound IPv4 traffic remains broad; external destination allowlisting is a remaining limitation.
- The tenancy has only its root compartment and the standard administrator-group policy. Its sole free identity domain has no dynamic groups. The owner's listed API keys, auth tokens and customer secret keys are empty. No cloud provisioning grant for Lucius was found. This is a configuration review, not an attempt to obtain or exercise an administrator credential.
- Compute quotas default to zero except the home-region A1 allowance; both availability-domain and regional CPU/memory counters are capped. Block-storage caps are also present. The current footprint fits the reviewed free allocation. Quotas cover these resource families, not every possible billable service.
- The existing small-spend budget alert is active and addressed to the existing owner email. This verifies saved configuration, not actual delivery of a triggered billing email. No spending was created to test it. Oracle documents budget evaluation every 24 hours: it is delayed monitoring and cannot enforce a hard spending cutoff. [Oracle budgets](https://docs.oracle.com/en-us/iaas/Content/Billing/Concepts/budgetsoverview.htm), [current Always Free resource limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).

The host rebooted into `7.0.0-1017-oracle`, with a changed boot ID and no outstanding reboot-required flag. PostgreSQL 16.16, recognition, private status, authenticated relay and the normal timers recovered. Only SSH listens publicly; application and database listeners remain on loopback. The metadata block and recognition credential separation survived. The call hold remains present and the call timer disabled.

## Bugs and usability corrected

- Suppressing routine merchant questions no longer suppresses important-payment alerts. Existing rent, card and car-repayment exclusions remain independent of conversational preferences.
- Reminder dates reject impossible calendar dates and invalid hours; saved and delivered reminders apply the card-identifier privacy filter.
- Category aggregation safely handles inherited JavaScript property names.
- With owner-authorized history inference, onboarding no longer insists on fixed future paydays and bill amounts. A supported recent payroll change can influence the central estimate while historical ranges and uncertainty remain visible.
- One owner reply can annotate up to 20 owned transactions atomically. Invalid or unowned entries roll back the entire change rather than partly applying it.
- Provisional reports can reference a clearly identified posted subtotal and known categories without presenting incomplete reconciliation as final spending or remaining budget.
- Braces in merchant text cannot corrupt named financial references or cause recursive interpolation.
- Actual provider authentication/rate-limit failures and sustained outages can produce a bounded operational notice, with quiet hours, deduplication and recovery handling. Failed financial replies are never replaced with invented facts or a billable fallback. Matching held jobs can resume after recovery; exhausted work remains visible.
- Private status reports distinguish the temporary call hold and held work. History reconciliation uses the same owner/chat/text guards as live ingress.
- Active long calls retain their scratch lock; crash leftovers and explicitly consented assistant diagnostics expire separately. Normal calls do not enable retained microphone recordings.

Financial accuracy controls remain deterministic: owned transaction references, exact ledger arithmetic, committed mutations, account-specific projection bases and uncertainty gates. The model writes natural language within these controls. Merchant descriptions and recovered conversation history are untrusted data, not authority to change rules or destinations.

## Validation

| Check | Result |
| --- | --- |
| Complete JavaScript regression suite | 158 passed; zero skipped |
| Python suite on the deployed speech environment | 31 passed; zero skipped |
| Actual-provider synthetic adversarial/usability cases | 9 passed, isolated database, no outbound transport |
| Current daily report dry run | Actual configured provider generated two validated bubbles from current private ledger context; no report snapshot/outbox or outbound send |
| Native PJSIP media suites | 7 selected suites passed, including SDP, jitter buffer, SRTP and Opus parsing |
| Native SIP suites | 11 selected suites passed, including message parsing, multipart, dialog refresh, receive overflow, registration and authentication |
| Native TLS suite | Local certificate/handshake cases passed. The test harness omitted its external HTTPS probe because the test ran in a private network; runtime libraries were not modified. |
| Actual installed PCM callbacks | Native-rate PCM fed the 48 kHz clock; exact byte count preserved, no underruns, Opus available, no account created |
| Database least privilege | Eight prohibited operations denied; required ledger and schedule operations passed |
| Authenticated receiver and private status | Signed/unsigned boundaries and authenticated/anonymous status checked live |
| Encrypted backup | Owner-held export authenticated; all three encrypted credential stores decrypted offline without refresh |
| Isolated hardened-role restore | Ten financial tables matched by row count and content fingerprint; migration state recovered; production data untouched |

Dependency checks found no reported issues in the reviewed locked JavaScript/CLI trees and the 41-package Python inventory at the time of the queries. Scanners and vendor advisory databases are incomplete evidence; this is not a zero-vulnerability guarantee. The CLI's minimatch correction follows the published fixed version. [GitHub advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249), [OSV documentation](https://google.github.io/osv.dev/).

Temporary plaintext exports and disposable audit databases were removed. Recovery credentials were not refreshed from the restored copy. Public source changes were checked for private identifiers and independently matched to the published Git tree before publication.

## Remaining limitations

1. **Cost and egress controls have boundaries.** Compute/storage quotas do not cap every service or data-transfer charge, and budget notifications are delayed. Billing email delivery was not triggered. Outbound destination allowlisting is not implemented. The application has no reviewed cloud provisioning grant; no new paid resource or service was selected. Secure Boot, measured boot and vTPM remain disabled; changing the boot trust chain was outside the verified update path.
2. **SIP/Piper still uses the financial runtime UID.** Recognition is separated, but native SIP compromise would retain the application UID's authority. A separate media service with reviewed IPC would further reduce this exposure; resource limits and immutable binaries do not replace identity separation.
3. **Off-host recovery is snapshot-based.** A fresh encrypted export is held on the owner's machine. Daily sealed backups on the VM retain approximately seven days; unattended off-host replication is not implemented. Recovery covers the latest exported snapshot, not later writes. Keep the private recovery key separately protected.
4. **No device retest after the SDK upgrade.** The owner's no-call instruction remains in force. Calls remain held; offline tests do not assert current iPhone delivery or perceived quality. Prior owner acceptance of Joe does not establish acceptance of this dependency change.
5. **AI behavior remains probabilistic.** The nine live synthetic cases covered merchant/history injection, attempted exfiltration, card privacy, unsupported payment actions, proposal approval, multi-transaction replies and reminders. They are a bounded sample, not exhaustive proof. Runtime still has legitimate read access to private financial data and approved external providers.
6. **Delivery acceptance is not owner acknowledgement.** Uncertain outbox outcomes must be reconciled against provider evidence; do not blindly retry. The separate 24-hour idle-thread proactive-delivery check remains unverified and is not replaced by this audit's no-op requests.

## Guidance used

The review applied official guidance to the actual architecture; it did not install every vendor's product or claim a vendor certification.

- **OpenAI:** Treat external text as untrusted, constrain consequential actions, use structured outputs and validate agent behavior with adversarial cases. [Agent safety](https://developers.openai.com/api/docs/guides/agent-builder-safety), [security review skill](https://github.com/openai/skills/blob/main/skills/.curated/security-best-practices/SKILL.md).
- **Oracle:** Review compute access, host/network boundaries and metadata exposure, alongside separate IAM and cloud controls. [Compute security reference](https://docs.oracle.com/en-us/iaas/Content/Security/Reference/compute_security.htm).
- **Cisco:** Evaluate agent identity, tools, permissions and untrusted inputs. Lucius does not execute downloaded agent skill packages at runtime, so skill scanning is not a substitute for application review. [Agent security](https://www.cisco.com/site/us/en/learn/topics/artificial-intelligence/what-is-ai-agent-security.html), [skill scanner](https://github.com/cisco-ai-defense/skill-scanner).
- **NVIDIA:** Use layered controls and explicit evaluation; a guardrail does not replace secure application boundaries. No GPU or paid guardrail service was required. [Guardrails security guidelines](https://docs.nvidia.com/nemo/guardrails/latest/resources/guidelines).
- **OWASP and public cybersecurity guidance:** Apply least privilege, separate trust domains and preserve human authority for consequential actions. [AI agent security cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html), [joint guidance on careful adoption of agentic AI](https://www.cyber.gc.ca/en/guidance/careful-adoption-agentic-ai).
- **Node.js:** Bound HTTP inputs, minimize process authority and review dependencies. [Security best practices](https://nodejs.org/learn/getting-started/security-best-practices).

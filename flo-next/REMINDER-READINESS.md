# Flo Next — timed reminder candidate (inactive)

December 8, 2026. Live Beta 9.2 and its verified manual notification pilot remain the stable baseline.

## Completed

- Private staging ledger and lifecycle functions deployed: `backend/reminders.sql`, including an additive device-registration revision trigger. Existing verified device stays registered. Reminder creation is gated by an independently provisioned, fresh worker heartbeat and a privileged activation switch; the worker cannot enable that switch. No live jobs, no cron, no automatic delivery.
- Separate reminders from assignments, one-time only, 30-day future horizon, a maximum of 20 pending reminders/account, one active reminder per device/minute. Exact-ID retries reconcile the saved record. Each approved reminder targets the verified current iPhone registration, not every account device.
- Correct local wall time: `backend/reminder-time.mjs` resolves supported US/UTC zones, rejects nonexistent and repeated DST times. Model proposes date/time/zone; approval card permits editing, warns if phone zone differs. Backend independently resolves the same wall time before scheduling. Default model zone is studio Central unless explicitly specified; user confirms zone.
- `backend/reminder-service.mjs`: authenticated management plus bounded delivery worker. Claims atomically, rechecks consent/device grant before sending, limits TTL to the five-minute due window. No blind resend on uncertain delivery. Apple acceptance is not device-display proof. Private message remains in the app, push contains only generic type and opaque ID.
- `backend/reminder-transport-candidate.sql`: service-role-only fixed management/worker RPC wrappers. `backend/reminder-context-candidate.sql`: additive typed proposal result contract and verified record reconciliation. These two SQL candidates are staged in GitHub, not applied.
- `backend/reminder-edge-candidate.json`: complete candidate Edge function bundle, separate user-authenticated management and dedicated scheduler-authenticated tick. Not deployed. Server configuration requires a securely provisioned FLO_NEXT_REMINDER_WORKER_KEY; never expose credentials in code/chat. No attempt to bypass prior blocked invocation.
- `backend/core-beta9.3-reminder-candidate.json`: same central AI controller and approved voice; typed reminder_create, reminder_list, reminder_cancel, only allowed when appropriate server readiness is verified. Read-only RPC path rejects writes. Candidate only, not deployed.
- `backend/reminder-client-candidate.json`: complete proposed index and service worker, unchanged chat submission path, editable approval cards, management list and notification-open handling. Candidate only, not copied to the live app. Private content retrieved only through authenticated routes.

## Verification

- 36 actual staging SQL assertions in `tests/reminders-lifecycle.sql` passed using rolled-back synthetic fixtures, including inactive gate, device enrollment and verification, exact ID retries, cross-account isolation, wrong/early/late claims, cancellation, matching provider receipts, non-replay, opt-out/re-enrollment, and privilege restrictions.
- 43 checks in `tests/reminder-candidate.mjs` passed: 14 deterministic time/date tests plus mocked management, delivery, and injected-model controller tests. These do not establish actual model semantic accuracy or live scheduled delivery.
- 48 prior architecture checks + 15 receipt-context checks passed against the candidate; candidate HTML and service-worker JS compiled. New transport/context SQL and real Edge/PWA integration are not yet tested end to end. No real reminders were created or sent.
- Live core and client source remain at the previously approved Beta 9.2 revisions. Manual notification receipt remains verified. The existing staging leaked-password-protection warning remains.

## Activation sequence — do not skip

1. Review and validate the staged transport/context SQL and candidate endpoint against the isolated staging project. Apply only reviewed migrations. Deploy the separate reminder endpoint with JWT verification enabled; keep reminder_control.enabled false.
2. Provision a dedicated scheduler credential through supported secure project settings (never in chat, GitHub or plaintext SQL). A trusted admin must configure a periodic authenticated scheduler invocation to the reminder endpoint; the current environment cannot complete secure provisioning. Supabase's supported scheduling documentation: https://supabase.com/docs/guides/functions/schedule-functions. Prior automated invocation was blocked; do not route around that restriction.
3. Complete pending real-model semantic release checks, including live durable-memory use, receipt continuity, reminder phrasing, date/time ambiguity, cancellation, mixed requests, and unsupported recurrence. Expand the real-model test corpus and run through an authorized evaluation environment. Preserve the single controller, no phrase matching.
4. After review and approved secure scheduler provisioning, privileged admin enables the isolated reminder control and verifies a fresh independently authenticated heartbeat. Do not enable merely to make a test pass. If disabled, old approvals must not revive after reactivation; increment generation when revoking the worker activation.
5. Deploy the matching candidate user and worker core bundles, verify source and authenticated UI, and replace the live client/service-worker only after the previous gates. Keep the stable Beta 9.2 source for rollback.
6. On the already-enrolled iPhone, have Chad naturally request a test reminder a few minutes in the future, confirm the message/time/zone, close the app, and verify actual banner + stored provider receipt + authenticated message retrieval. Test cancel, device revoke, no duplicate, and missed-time behavior. Only then call timed reminders working. The initial notification body is generic for privacy.
7. Recurring reminders, proactive briefings, preparation worker activation, calendar and email are separate future capabilities.

## Current blocker

The trusted periodic scheduler has not been provisioned; its activation switch is off. The full real-model semantic gate also remains outstanding. Do not tell Chad that a reminder is scheduled or that Flo is working on it in the background. The live manual notification pilot and existing chat remain available.

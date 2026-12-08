# Flo Next — development handoff

Updated 2026-12-07, Beta 8.

## Resume here
- Beta UI is isolated at `/flo-next/`; the original Flo app and its production backend are unchanged.
- Latest feature commit: `9c253c3589c6de5ab929c3438efcc524be45ef69`. Beta 8 adds the persistent assignment tracker, with explicit conversational capture, a due date in America/Chicago, ownership (Flo or Devon), and status management.
- Separate staging Supabase project. Existing user and worker functions remain unchanged. New `flo-next-assignments` Edge function v1 is ACTIVE with JWT verification enabled. It authenticates against the configured beta user and calls a service-role-only invoker RPC, which verifies the current studio access gate. The task table is private, RLS-enabled, and has no client access grants. The SQL migration and endpoint source are in `flo-next/backend/`.
- Tasks use unique IDs and revision-based updates. Creation and updates require an explicit button click and a matching server receipt. Retrying an uncertain write uses the original ID and payload; a stale edit is never silently rebased. Existing task data are scoped to the authorization epoch. Maximum 100 assignments. Delete is available. No real test tasks were left behind.
- Beta 7 memory remains intact. The beta also has durable queued studio reads, recent completed conversation recovery (up to four turns), live booking and instructor adapters, editable drafts, and user-approved saved notes (maximum 40).
- Assignments are distinct from memory. Direct chat commands such as "Can you follow up with Morgan by Friday?" and "What's on your list?" invoke the tracker, not a new general model tool. The current parser covers explicit assignment requests and unambiguous date patterns; it is not full natural-language intent resolution. The general AI controller does not yet read the assignment ledger as context. The tracker does not send reminders, execute work or contact people.

## Verification
- Beta 8 SQL: 9 transaction checks passed, including idempotent create/update, list, stale revision rejection, unauthorized account rejection, explicit confirmation, and delete. Test transaction rolled back. RLS enabled; anon/authenticated RPC execution denied.
- Endpoint: 11 input validation tests passed; deployment re-fetched as ACTIVE v1, JWT verification true. Authenticated HTTP end-to-end call still requires a real beta session.
- UI: 19 parser checks, 8 simulated UI/API tests, and JS syntax compilation passed. Latest committed blob verified. GitHub Pages live propagation and iPhone test not verified.
- Security advisor: RLS-with-no-policy informational notes are intentional for service-only private tables; separate staging Auth warning for leaked-password protection remains.
- Phone test: open Beta 8, ask "Can you follow up with Morgan by Friday?", review task/owner/date, tap Add assignment, ask "What's on your list?", sign out and back in and check the same list. Edit status to Completed and verify it persists. Use a fictional test name and delete the test assignment afterward.

## Next development priorities
1. Connect verified assignment reads to the general AI controller (read-only first), so natural-language follow-ups and planning can reason over the ledger, not just exact tracker commands. Extend intent resolution and safe model-proposed assignments while retaining user-controlled writes and receipts.
2. Add a server-side due-work scheduler and bounded execution, first for internal read-only preparation. Then add unseen-result push notifications and explicit approvals for external consequences. A due date alone is not a scheduled job.
3. Reintroduce personal calendar/email through individually authorized scopes; no access through the studio-only consent gate until verified.
4. Expand historical studio/business intelligence with verified source coverage.
5. Final interface and studio health dashboard after reliable intelligence and execution.

## Guardrails
No secrets, live personal data or credentials in this handoff or client code. Model output is not authorization. Never claim an action succeeded without a receipt. Keep the original app available. Reconcile the live deployed state with this handoff before modifying either backend.

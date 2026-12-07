# Flo Next — development handoff

Updated 2026-12-07, Beta 7.

## Resume here
- The new beta is isolated at `/flo-next/`. The original app's root entry point and backend remain unchanged.
- Latest feature commit: `bc90ec48ae1e3d863fbe344f2b0dfbabf1878f8a` (chat memory proposal).
- Separate staging Supabase project is active and a read-only SQL connectivity check succeeded. Deployed edge functions: `flo-next-user` v24 and `flo-next-worker` v22. Beta 7 uses the existing memory API; no backend changes or migrations were needed.
- The beta uses a durable server-side queue, a single model controller, live studio-read adapters, recent completed conversation recovery (up to four turns), editable drafts, and explicit saved notes with a maximum of 40. These are implemented capabilities, not a claim that all live provider calls have been retested on this date.
- Beta 6 added user-managed memory. Beta 7 recognizes explicit "Remember that ...", "Remember: ...", and "Save this as a memory: ..." statements in chat, opens an editable proposal, and writes only on the explicit Save click. Ordinary questions and "remember to" tasks are not captured as memory.
- Keep the beta separate; do not replace the original app or broaden access without a verified migration plan.

## Verification
- Committed Beta 7 file re-fetched and JS syntax compiled successfully.
- 16 parser/content checks and 11 simulated UI/API checks passed: proposal/cancel, edited content, matching receipt, disabled memory, uncertain save, stable retry ID, conflict reconciliation, stale revision, active work, and replacement of unsaved proposals.
- Real iPhone browser test and GitHub Pages deployment verification remain pending; a commit is not proof of deployment.
- Suggested combined test: type "Remember that we prefer direct bookings to discounts.", choose the Business policy category, approve once, verify in Memory, then ask for a relevant studio marketing recommendation. Do not use sensitive or real client details in tests.

## Next development priorities
1. Durable responsibilities: explicit task creation from ordinary chat, owner, due date, status, follow-up, update/close, and duplicate protection. Keep authorization and receipts enforced server-side. Start with a dedicated staging ledger and a small live end-to-end test; distinguish responsibilities from durable memory.
2. Background preparation and proactive monitoring: recoverable scheduled jobs, safe notification delivery only for unseen results, and approval where actions have external consequences.
3. Reintroduce personal calendar/email adapters through individually authorized sources; no access via the staging studio-only consent gate until explicitly enabled and verified. Restore no production credentials by copying them into browser code.
4. Expand historical studio/business intelligence using verified source coverage, not invented metrics.
5. Review the interface and studio health dashboard after the assistant's intelligence and reliable execution are established.

## Guardrails
No secrets, live personal data or credentials in this handoff or client code. Model output is not authorization. Never claim an action succeeded without a receipt. Use least privilege and keep the original app available during beta testing.

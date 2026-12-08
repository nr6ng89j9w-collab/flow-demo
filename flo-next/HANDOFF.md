# Flo Next — development handoff

Updated December 7, 2026. Beta 9.2 conversation-quality correction; original pink-and-gray Beta 9.1 presentation retained.

## Mandatory first step
Read [ARCHITECTURE.md](ARCHITECTURE.md) before touching code. All natural language goes through one model controller. Never patch phrase lists. Chad prefers a relaxed, concise human texting style; answer the question first. Preserve original Flo and isolated staging.

## Current source and deployments
- UI: `flo-next/index.html`, Beta 9.2, commit `3e2e67018ad3d989b2a263d6185207f2e5b07ece`, blob `8e94495460e68748a82e2494f671b87e7afeb721`. Only the build label changed from Beta 9.1; chat JavaScript, layout, and CSP unchanged. Chad's screenshots verified the Beta 9.1 pink/gray interface and real studio reads on iPhone.
- Backend: `flo-next/backend/core-beta9.2.json`, blob `77dcbf84200aa7889039d0321fa3d10172cf71f5`. Deployed identical shared source in flo-next-user v27 and flo-next-worker v25, both ACTIVE, JWT verified; deployment sources re-fetched and matched. Assignment endpoint v1 and DB unchanged. Prior bundle retained in `core-beta9.json`.
- Screenshots exposed three problems: requested short advice replaced by a memory approval card, unsolicited Instagram draft on a priority question, and inconsistent class ranking across replies. Ordinary style feedback is now explicitly a current conversation instruction, not a durable save request. Memory proposals must have clear save intent. A read plan explicitly declares any requested post-read proposal kind and whether an independent answer is required; composer cannot introduce an unplanned proposal. Direct or mixed requested proposals retain the informational answer and append a safe approval message. Action-only updates use verified ledger ID/revision and safe approval text.
- Studio booking advice uses studio_bookings. studio_promotion is reserved for requested draft copy. Both projections use one eligible class ranking and shared evidence. The model can personalize the baseline with an actual reason; restatements and explanations preserve previous scope/order unless new evidence or a changed criterion warrants a change.
- No client-side intent routing; no additional external permissions, model write access, or production changes. Existing memory and assignment writes require user approval and matching server receipts. No personal calendar/email/push or independent assignment execution yet.

## Verification and release gate
- 48 reproducible regression checks passed with updated bundle and unchanged interface; includes earlier 37 plus 11 answer-first, proposal-scope, context/restatement, explicit drafting, and consistent class ranking tests. Tests inject model outputs and do not prove model comprehension.
- Both core functions deployed and source verified; no new migrations. Previously verified SQL ledger and queue tests remain applicable.
- Real-model semantic evaluation now has 18 synthetic cases, including unseen requests for casual tone, prioritization explanations, advice without memory/drafts, mixed explicit memory+advice, and explicit drafts. `node flo-next/tests/model-eval.mjs` requires secure `FLO_NEXT_EVAL_API_KEY` and appropriate model. Not run here because no authorized evaluation key available in the execution environment. Do not claim live semantic tests passed.
- Real iPhone screenshots confirmed Beta 9.1 rendered but its behavior failed qualitative testing. Chad's subsequent Beta 9.2 screenshots confirm the new version served on his phone and demonstrate a successful natural-language studio-priority response followed by a contextual marketing-advice question about the Mixed Equipment class. The response identifies the correct class from context, suggests personal invitations and an Instagram Story concept, and does not visibly attach an unsolicited draft or memory approval. This is a qualitative live pass for these two observed turns, not the complete semantic or assignment-lifecycle release gate. Previous staging Auth leaked-password protection warning remains.
- `node flo-next/tests/regression.mjs` for structural tests.

## Latest development session — stable Beta 9.2, inactive preparation candidate

Chad explicitly approved Beta 9.2's conversational style as the baseline and asked for maximum independent progress without further questions. Do not change voice, prompts, frontend or live core while preparing future capabilities unless a demonstrated regression requires it.

- Verified live frontend blob `8e94495460e68748a82e2494f671b87e7afeb721` and core bundle blob `77dcbf84200aa7889039d0321fa3d10172cf71f5` remain unchanged. Deployed flo-next-user v27 and flo-next-worker v25 remain ACTIVE and match the Beta 9.2 source exactly. Existing 48 structural regressions passed again.
- Ran `tests/staging-lifecycle.sql`: 24 actual staging DB assertions covering memory save/retry/read/forget, assignment completion/retry/isolation and recovered conversation; all rolled back.
- Built the **inactive** scheduled preparation foundation: private DB ledger/functions in `backend/scheduled-preparations.sql`, worker candidate `backend/preparation-worker.mjs`, fixed store/reader adapter candidate `backend/preparation-adapters.mjs`. No live route, public RPC wrapper, recurring job or client access added. This reuses the existing central controller and projection factories; no alternative intelligence. Supports explicitly approved one-off booking review or promotional draft preparation tied to a Flo-owned assignment, approved due time, date scope, consent epoch, memory revision and assignment revision. Unseen result is separate from task completion; no external actions.
- Actual DB tests: 33 preparation lifecycle + 6 lease-bound memory assertions, all rolled back. Simulated worker 24 + adapter 17 assertions passed. Zero synthetic preparation rows remain. Client table and schedule privileges denied; no preparation cron registered.
- Attempted private synthetic real-model evaluation. Invocation was blocked by safety controls, not a model failure; do not work around the block. No eval tickets/requests issued. Disabled separate `flo-next-eval` function v2 (410 response); temporary pg_net extension removed, ticket privileges revoked. Secure local model-eval route remains a release blocker. Do not claim 18 real-model cases passed.
- Security advisor: service-only private tables have intentional RLS without client policies; the existing Auth leaked-password protection warning remains.
- Full implementation, testing, activation steps, and calendar/email readiness are in [PREPARATION-READINESS.md](PREPARATION-READINESS.md). No new calendar/email provider account has been connected. No scheduled preparation will execute until a trusted trigger and authenticated integration are enabled after release validation.

## December 8 — live assignment recall smoke test passed

- Chad tested Beta 9.2 on iPhone with the studio-supplies assignment due Friday and then asked naturally what Flo was tracking. Screenshot showed the user-owned supplies task, Flo-owned Morgan follow-up, duplicate Morgan records and no overdue items.
- Verified read-only against the actual staging database: the latest matching turn completed December 8 at 11:21:30 UTC with response status answered and a successful assignment_list/current source. One matching open supplies task assigned to Devon and two matching open Morgan tasks assigned to Flo, all due December 11. This is verified persisted-ledger recall, not merely conversation history.
- Duplicate detection across separately approved records is still a UX improvement; prior idempotency tests covered retrying the same request, not semantically equivalent separately approved requests. Leave existing records untouched unless the user approves a change.
- Next live test: natural-language assignment completion, user approves the proposed update, then asks what remains open. Confirm stored status via read-only DB check. Durable saved-memory application and the full real-model semantic evaluation remain release gates. No change to baseline code or inactive background preparation candidate.

## December 8 — live assignment completion verified, receipt continuity gap

- Chad's natural-language completion request matched the existing supplies assignment: the 11:23:58 UTC completed turn used assignment_list/current and produced assignment_update with proposed status completed. The persisted task was updated at 11:24:16 UTC to completed, revision 2. Zero matching supplies tasks remain outstanding.
- The next user turn ("Thanks", 11:24:21 UTC) received a stale request to approve the change, even though the database had already committed it. No source read occurred on that turn. This is a missing verified write-receipt feedback path into conversation context, not an intent-parser problem. Do not patch wording or treat the task as unsaved.
- Completion/update persistence passes. Independent post-completion open-list lookup has not yet been observed; full assignment conversational continuity therefore remains partially verified. Repair the verified receipt/context connection without changing Beta 9.2's approved voice or reintroducing keyword routing. Never infer a receipt from assistant text. Only treat an actual committed matching record as evidence. Keep existing records intact.
- Durable saved-memory use and the broader real-model evaluation are still release gates. The scheduled preparation candidate remains inactive.

## Next priorities
1. Verify Beta 9.2 at https://nr6ng89j9w-collab.github.io/flow-demo/flo-next/?v=9.2. Re-evaluate naturally phrased studio advice, context, explicit memory and assignment lifecycle with the real model. No new capabilities until these gates pass.
2. After verification, activate the tested preparation candidate following PREPARATION-READINESS.md: reviewed private RPC transport, authenticated management/typed model proposal, trusted periodic worker invocation, then one live closed-app smoke test. Add unseen-result delivery/push and individually authorized personal calendar/email afterward. Historical business intelligence and dashboard later.

## Never
Store credentials in client code, logs or version control. Claim that proposals have been executed. Restore old phrase-routing logic. Change original production Flo.

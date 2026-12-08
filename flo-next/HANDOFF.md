# Flo Next — development handoff

Updated December 7, 2026. Beta 9.1 presentation refresh; Beta 9 intelligence unchanged.

## Mandatory first step
Read [ARCHITECTURE.md](ARCHITECTURE.md) before touching any code. Chad explicitly rejected phrase-dependent routing; do not reintroduce it. His priority is a natural-language executive assistant, not interface polish. Preserve original Flo and the isolated staging beta.

## Current source and deployments
- UI: `flo-next/index.html`, Beta 9.1, presentation commit `1767c93708160a4927868e6378235dcce960fe0c`. Client blob `628076d60fe7f385b21c2ed299303950c937d83f`. Restored the exact original logo from `app/index.html`, pink user/gray assistant bubbles, rounded composer and white background. Existing management buttons remain; no legacy dashboard navigation imported. JavaScript, CSP and all existing element IDs unchanged byte-for-byte or identically as applicable.
- Versioned backend: `flo-next/backend/core-beta9.json` (blob `86e9b2f1872019c20ae06e2ef90fdeabf1cda543`). Both deployed functions re-fetched and matched source: flo-next-user v26, flo-next-worker v24, JWT verification enabled. Separate flo-next-assignments v1 unchanged.
- New additive result contract stored at `flo-next/backend/model-proposal-result.sql`. Accepts typed proposal metadata in queued results; existing turns/clients remain compatible. No tables or production data deleted.
- Browser has no natural-language task or memory parsers. All valid chat messages use action submit to flo-next-user. The shared controller selects assignment_list, assignment_create, assignment_update, memory_save, existing studio and memory tools. The model's proposed updates require a verified ledger ID/revision. Existing task and memory writes still require explicit UI confirmation. The controller's assignment RPC is restricted to list; no model write access.
- Recent proposal context is retained as an unapproved draft. Result recovery uses stable turn IDs for newly created assignments/notes, local opaque dismissal IDs, and existing idempotent write paths. On restore, only the most recent unclosed proposal is shown. Model cannot assume a proposal has been approved. Manual deletion/forget uses management buttons.
- Memory communication/routines projections use bounded explicit category filtering, not word lists; model judges relevance. Instructor exact name/identity verification and public class-name allowlists remain intentional data/identity protections.
- Existing studio data adapters, background queue, assignment ledger, saved notes, and original app preserved. No personal calendar/email/push, no automatic assignment execution.

## Verification and honest release status
- All 37 reproducible regression checks passed again after the Beta 9.1 visual refresh against the new UI and unchanged source bundle, using synthetic data and injected model outputs. Includes 15 varied actual client submission tests, planner/compose orchestration, permissions, stale revision rejection, invalid date rejection, studio regression, memory scopes, and write-blocked read RPC.
- Live SQL transaction tested claim, lease, invalid proposal rejection, typed proposal completion/retrieval and ledger read; rolled back, no synthetic rows retained. Earlier Beta 8 ledger transaction and endpoint validation tests remain relevant.
- Both deployed core functions confirmed ACTIVE with matching source. Browser syntax compiled. Frontend committed, Pages propagation and authenticated phone smoke test remain unverified.
- These are structural and simulated tests, not actual LLM intent accuracy. A real-model synthetic evaluation and authenticated end-to-end test are still release gates. Do not claim the model has been retrained or that it passed live language tests.
- Previous Beta 8 security advisor noted staging Auth leaked-password protection disabled; remains separate outstanding issue.
- Test command: `node flo-next/tests/regression.mjs`.
- Real-model release gate: `node flo-next/tests/model-eval.mjs` with `FLO_NEXT_EVAL_API_KEY` set securely in the environment. Twelve synthetic semantic cases; not run in this audit.

## Next steps in order
1. Verify Beta 9.1 served at https://nr6ng89j9w-collab.github.io/flow-demo/flo-next/?v=9.1. Run real-model semantic evaluation over fresh phrasings, mixed requests and contextual corrections; run a phone smoke test with safe fictional data. Fix architectural failures, not keywords.
2. Verify model reads a saved assignment, proposes a change via context, and reads actual completed state after approval. Check memory proposals and existing studio reads. No independent feature development until those gates pass.
3. Add server-side scheduled, bounded internal execution, real receipts and unseen-result notifications; personal integrations only with individually authorized scopes. Keep all new capabilities inside shared controller.
4. Historical business intelligence, later UI/studio health dashboard.

## Never
Store credentials in browser code, version control, logs or handoff. Claim actual execution from a proposal. Change original production Flo. Use phrase matching to make individual conversational tests pass.

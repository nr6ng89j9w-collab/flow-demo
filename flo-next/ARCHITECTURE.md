# Flo Next — architectural contract
Effective Beta 9, December 7, 2026. Applies to all future Flo Next work.

## Non-negotiable invariants
1. Every valid free-form conversational turn uses the same server-owned model controller. The browser passes the user's message, unchanged except boundary whitespace, through the authenticated durable turn admission path. No phrase matching, regular-expression intent classification, or local chat dispatch.
2. The model selects typed capabilities using current conversation context and authorized tool definitions. Do not create a separate AI engine or prompt router for a new feature. Foreground and worker versions must use identical shared controller source.
3. Deterministic code handles input validation, identity grounding, access scope, provider projections, date/calendar arithmetic, storage, approvals, idempotency, receipts, and rendering. These checks may reject an unsafe or unverified model argument but must never select intent from the user's wording.
4. Model outputs and provider data are untrusted. No model output is authorization. A proposal is never an executed action. All writes require the existing authorized confirmation path until a separately designed, user-authorized standing permission is verified. Never claim a write or external action succeeded without a matching receipt.
5. Read verified live state for claims about assignments, bookings, or saved notes. A previous proposal is not proof that it was approved. Never invent identifiers or silently substitute an unrelated data source. Recheck authorization before reads and delivery.
6. Keep structured management buttons for explicit actions (not conversational shortcuts). Do not require Devon to learn command syntax. If context is genuinely ambiguous, clarify naturally.
7. Every capability change requires an architecture review, repeatable regression tests, and real-model semantic evaluations over diverse unseen phrasings, follow-ups, corrections, negative cases, and mixed requests. Do not call mock tests evidence of actual model comprehension. Never tune production routing by adding the failed phrase to a keyword list.
8. Deploy the identical versioned backend source to both user and worker entrypoints. Verify source, DB contract, authenticated end-to-end operation and live client version. Do not confuse a commit, deployed code, or simulated test with a verified live workflow.
9. Maintain HANDOFF.md and versioned source/test assets in the repository. Protect the original Flo app and its production backend; all Beta changes stay in the isolated staging project.
10. No feature milestone overrides these invariants. If an invariant fails, stop feature development and correct the architectural problem before continuing.

## Release gate
Run `node flo-next/tests/regression.mjs`. This checks the actual client admission path with varied phrasings, controller orchestration with injected model outputs, proposal/permission validation, memory category filtering, and prevention of mutations through the read adapter.
Run `node flo-next/tests/model-eval.mjs` with `FLO_NEXT_EVAL_API_KEY` set in a secure local environment (and `FLO_NEXT_EVAL_MODEL` if needed to match the deployed model). This uses paid model calls with synthetic data only. It must pass before calling the release semantically verified. No client data or credentials in the test corpus. An authenticated phone smoke test remains required.
If a feature requires changing the invariant itself, document the rationale and obtain Chad's agreement instead of quietly creating a workaround.

## Scope
Beta 9 implements model-selected task reads, assignment creation/update proposals, and durable memory-save proposals. Manual assignment deletion and memory deletion remain explicit management controls; the model should direct users there. Assignments are tracking records, not automated execution or reminders. Calendar/email/push remain future integrations. No expansion of source permissions or account access is implied.

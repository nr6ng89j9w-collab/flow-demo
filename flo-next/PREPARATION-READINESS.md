# Flo Next — independent preparation candidate

December 7, 2026. Live Beta 9.2 remains the conversational and interface baseline. This is a staged, inactive capability; do not call it a released feature.

## What exists now

- Private staging ledger and lease-bound SQL functions: `backend/scheduled-preparations.sql`. The deployed private schema has been verified with synthetic transactions. No public RPC wrappers, live HTTP routes, cron activation or model access to writes.
- Candidate runner: `backend/preparation-worker.mjs`. It executes using the same unchanged Beta 9.2 createTurn/runTurn controller, model, voice, and allowed studio evidence tools. It restricts each approved job to its specific read/draft kind and date window.
- Candidate store and reader: `backend/preparation-adapters.mjs`. Uses exact parameterized SQL calls and existing verified Arketa and memory projection factories. The server must bind credentials to the authenticated account. No secrets in the repository.
- An approved job is tied to a particular Flo-owned assignment and revision, account consent epoch, memory context revision, explicit execution time, kind, date scope and optional memory permission. A scheduled job can prepare a studio booking review or editable promotional draft; cannot contact people, post, book, send mail, write calendar entries, edit assignments, or store memory.
- A job is not an assignment completion. It records a separate durable preparation result only after an actual verified source read and matching commit receipt. Results start unseen and can be acknowledged. Retries are bounded; uncertain commits are not blindly replayed. Changed assignments or withdrawn consent suppress stale results. Scheduled jobs expire after a bounded recovery window and results have a seven-day retention design, enforced by the sweep function when activated.

## Verification

- 24 existing memory/assignment/queue/continuity assertions against the actual staging DB.
- 33 preparation lifecycle assertions against the actual staging DB.
- 6 lease-bound memory assertions against the actual staging DB.
- 24 runner and 17 store/reader checks with injected synthetic model/provider fixtures and the actual unchanged core/projections.
- Existing 48 architecture regressions rerun successfully.
- All SQL test transactions rolled back. Zero preparation rows remain. Client roles cannot read the preparation table or execute its scheduling function. No preparation cron exists. Live core sources match the approved Beta 9.2 bundle exactly; user v27 and worker v25 unchanged.
- The fixed synthetic real-model evaluation transport was attempted but invocation was blocked by safety controls. No tickets or calls were issued. The separate eval function is now a disabled 410 response; networking extension removed and ticket execution permissions revoked. Do not attempt to bypass this blocker. Existing `tests/model-eval.mjs` remains the approved secure-local evaluation route. The 18 real-model cases are still unverified.
- Existing staging Auth leaked-password protection warning remains. Private service-only tables intentionally have RLS and no client policies.

## Activation gates — in order, no shortcuts

1. Pass the real-model Beta 9.2 semantic evaluation and authenticated end-to-end memory/assignment checks before releasing new conversational capabilities.
2. Review the private candidate SQL and test results. Add narrowly scoped server-only transport bindings to the preparation functions, authenticated management routes and explicit approval UI; verify actual authenticated identity and consent. No browser SQL, no service key in frontend. Do not let model output authorize its own write.
3. Add a typed scheduling proposal to the shared central planner (never a phrase parser). Read actual assignment ID/revision and resolve run time in America/Chicago. User explicitly reviews the assignment, objective, schedule, source window and memory permission. Add tests for ambiguous dates, cancellation, and mixed requests; rerun semantic tests.
4. Connect the candidate runner to the trusted server worker and verified read adapters. The existing live worker has no independent periodic invocation; current chat kick is not a scheduler. Establish a securely authenticated periodic trigger through the supported deployment path; do not enable until reviewed. Verify one real approved internal job while the phone is closed, duplicate suppression, recovery and cancellation. Start with one-off preparations, not standing recurring monitoring.
5. Expose prepared results in Flo's existing messaging/assignment experience. Add optional push only after separately authorized notification delivery is verified: generic notice, unseen-only check, atomic claim and provider receipt. No sensitive message content in push.

## Calendar and email integration readiness

The approved Beta 9.2 controller already defines organizer, email_review and followup_review and the existing adapter layer contains bounded organizer/email projections, but the staged tool allowlist and account gate intentionally exclude them. The live studio transport only reads Arketa class information. The legacy email projection describes approved app-provided inbox-review summaries, not independent access to a mailbox. Do not pretend an actual new integration exists.

Next, establish which calendar and mailbox providers Devon wants to authorize. Use provider-native authorization and minimal read-only scopes, store tokens securely server-side, bind each provider identity to the authenticated Flo account, and handle expiration and revocation. Enable foreground and background scopes independently. Normalize verified events/messages into the existing adapter contracts; preserve uncertainty, time zones, result bounds, and account isolation. Connect these as tools of the same central intelligence; never add an alternative conversational engine. Start with verified read-only calendar and limited mail review, then separate user-approved proposals for writes if desired. No account credentials, external authorizations, email sends or calendar edits were requested or used in this development session.

## Tests

- `node flo-next/tests/regression.mjs`
- `node flo-next/tests/preparation-worker.mjs`
- `node flo-next/tests/preparation-adapters.mjs`
- Run `tests/staging-lifecycle.sql`, `tests/preparation-lifecycle.sql`, and `tests/preparation-memory.sql` only in the isolated staging project. All use synthetic accounts and roll back.
- Real-model `tests/model-eval.mjs` requires secure authorized evaluation environment and is a separate release requirement.

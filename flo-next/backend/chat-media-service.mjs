// Only called by authenticated edge handlers. Account and lease come from the server.
const knownErrors = new Set(["invalid_media","media_missing","media_expired","media_conflict","media_denied",
  "media_sealed","media_count","media_quota","retention_limit","active_limit","turn_conflict","history_unavailable"]);
export function makeChatMedia(project, key, request = fetch) {
  const headers = {apikey:key, "Content-Type":"application/json"};
  if (!key.startsWith("sb_secret_")) headers.Authorization = "Bearer " + key;
  async function call(accountId, turnId, action, args = {}) {
    const response = await request(project + "/rest/v1/rpc/flo_next_chat_media", {
      method:"POST", headers, redirect:"error", signal:AbortSignal.timeout(16000),
      body:JSON.stringify({p_account:accountId, p_turn:turnId, p_action:action, p_args:args})
    });
    if (!response.ok) {
      const err = await response.json().catch(() => null);
      throw Error(knownErrors.has(err?.message) ? err.message : "media_unavailable");
    }
    return response.json();
  }
  return {
    call,
    claim:(accountId, turnId, epoch, request, ids, refs) => call(accountId, turnId, "claim", {epoch,request,ids,refs}),
    list:(accountId, turnId) => call(accountId, turnId, "list"),
    forWorker:(accountId, turnId, lease) => call(accountId, turnId, "model", {lease})
  };
}

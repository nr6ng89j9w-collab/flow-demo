-- The one-off eval invocation was blocked; no tickets or requests were issued.
-- The temporary eval edge function was replaced with a 410 response.
DROP EXTENSION IF EXISTS pg_net;
REVOKE EXECUTE ON FUNCTION public.flo_next_rpc_take_eval_ticket(text) FROM service_role;
REVOKE ALL ON flo_next_stage.semantic_eval_tickets FROM service_role;

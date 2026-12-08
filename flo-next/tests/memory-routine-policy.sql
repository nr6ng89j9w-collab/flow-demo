-- Pure predicate checks. No grant or memory note is persisted or changed.
do $test$
declare a flo_next_stage.memory_routine_grant;g flo_next_stage.account_gate;c flo_next_stage.memory_routine_control;
 aid uuid:='12345678-1234-4234-8234-123456789abc';t timestamptz:='2026-12-08T12:00:00Z';
begin
 g.account_id:=aid;g.epoch:=4;g.enabled:=true;g.background_enabled:=true;
 g.scope:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}';
 c.enabled:=true;c.release_started_at:=t;
 if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'missing grant accepted';end if;
 a.account_id:=aid;a.grant_id:='12345678-1234-4234-8234-123456789abd';a.access_epoch:=4;a.consent_version:=1;a.granted_at:=t+interval '1 minute';
 if not flo_next_stage.memory_routine_current(a,g,c) then raise exception 'valid grant denied';end if;
 a.revoked_at:=t+interval '2 minutes';if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'revocation failed';end if;a.revoked_at:=null;
 a.access_epoch:=3;if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'stale epoch accepted';end if;a.access_epoch:=4;
 a.account_id:='12345678-1234-4234-8234-123456789abe';if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'cross account accepted';end if;a.account_id:=aid;
 a.granted_at:=t-interval '1 minute';if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'pre-release grant accepted';end if;a.granted_at:=t+interval '1 minute';
 a.consent_version:=2;if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'wrong consent accepted';end if;a.consent_version:=1;
 g.background_enabled:=false;if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'background revoked';end if;g.background_enabled:=true;
 g.scope:=jsonb_set(g.scope,'{backgroundSources,memory}','false'::jsonb);
 if flo_next_stage.memory_routine_current(a,g,c) then raise exception 'memory scope revoked';end if;
end $test$;
select '9 pure memory grant predicate assertions passed' as result;

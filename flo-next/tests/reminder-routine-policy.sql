-- Pure policy tests. Composite fixtures are local variables, never persisted devices or permissions.
-- The candidate migration must be installed in an isolated transaction before these tests.
do $test$
declare c flo_next_stage.reminder_control;g flo_next_stage.account_gate;d flo_next_stage.push_pilot_devices;
 a flo_next_stage.reminder_routine_grant;original flo_next_stage.reminder_routine_grant;
 device_original flo_next_stage.push_pilot_devices;gate_original flo_next_stage.account_gate; control_original flo_next_stage.reminder_control;
 t timestamptz:='2026-12-08T12:00:00Z';
begin
 c.enabled:=true;c.routine_release_enabled:=false;c.pilot_kind:='conversation';c.routine_started_at:=t;c.generation:=12;
 if flo_next_stage.routine_release_current(c) then raise exception 'release_default_off';end if;
 c.routine_release_enabled:=true;c.pilot_until:=t+interval '2 hours';
 if flo_next_stage.routine_release_current(c) then raise exception 'pilot_cannot_be_permanent';end if;
 c.pilot_until:=null;c.routine_started_at:=null;
 if flo_next_stage.routine_release_current(c) then raise exception 'missing_release_epoch';end if;
 c.routine_started_at:=t;
 if not flo_next_stage.routine_release_current(c) then raise exception 'release_predicate';end if;
 control_original:=c;
 g.account_id:='12345678-1234-4234-8234-123456789abc';g.enabled:=true;g.background_enabled:=true;g.epoch:=4;
 g.scope:='{"sources":{"studio":true,"organizer":false,"email":false,"memory":true},"backgroundSources":{"studio":true,"organizer":false,"email":false,"memory":true}}';
 d.account_id:=g.account_id;d.endpoint_hash:=repeat('a',64);d.enabled:=true;d.access_epoch:=4;d.registration_revision:=7;d.test_state:='accepted';d.last_test_at:=t;
 gate_original:=g;device_original:=d;
 if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'missing_grant_not_denied';end if;
 a.account_id:=g.account_id;a.grant_id:='12345678-1234-4234-8234-123456789abd';a.access_epoch:=4;a.device_hash:=d.endpoint_hash;
 a.device_revision:=7;a.generation:=12;a.consent_version:=1;a.granted_at:=t+interval '1 minute';
 original:=a;
 if not flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'valid_grant_not_accepted';end if;
 a.revoked_at:=t+interval '2 minutes';if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'revocation_not_enforced';end if;a:=original;
 a.consent_version:=2;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'unknown_consent_not_denied';end if;a:=original;
 a.granted_at:=t-interval '1 minute';if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'stale_consent_not_denied';end if;a:=original;
 c.generation:=13;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'generation_changed';end if;c:=control_original;
 d.registration_revision:=8;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'device_revision_changed';end if;d:=device_original;
 d.enabled:=false;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'device_opt_out';end if;d:=device_original;
 d.test_state:='none';if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'unverified_device';end if;d:=device_original;
 d.endpoint_hash:=repeat('b',64);if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'wrong_device';end if;d:=device_original;
 d.account_id:='12345678-1234-4234-8234-123456789abe';if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'cross_account';end if;d:=device_original;
 g.epoch:=5;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'account_epoch_changed';end if;g:=gate_original;
 g.background_enabled:=false;if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'background_revoked';end if;g:=gate_original;
 g.scope:=jsonb_set(g.scope,'{backgroundSources,studio}','false'::jsonb);if flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'scope_revoked';end if;g:=gate_original;
 c.enabled:=false;if flo_next_stage.routine_release_current(c) then raise exception 'service_disabled';end if;
 -- A temporarily unavailable service does not manufacture or erase the stored user's consent.
 if not flo_next_stage.routine_grant_current(a,g,d,c) then raise exception 'consent_service_conflated';end if;
end $test$;
select '20 pure persistent permission policy checks passed' as result;

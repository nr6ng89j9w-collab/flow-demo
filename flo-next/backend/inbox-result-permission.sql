-- Required by finish_turn when saving an email_review result.
grant select(account_id,inbox_review,enabled_at) on flo_next_stage.school_permission to service_role;

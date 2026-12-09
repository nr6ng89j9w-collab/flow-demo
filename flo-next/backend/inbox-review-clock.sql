do $clock$
declare dispatch text;
begin
 select rtrim(btrim(command,E' \t\r\n'),';') into strict dispatch from cron.job where jobname='flo-next-reminders' and active;
 if position('/functions/v1/flo-next-reminders' in dispatch)=0 or position('vault.decrypted_secrets' in dispatch)=0 then raise exception 'unexpected scheduler';end if;
 dispatch=replace(replace(dispatch,'/functions/v1/flo-next-reminders','/functions/v1/flo-next-inbox-review'),'30000','120000');
 perform cron.schedule('flo-next-inbox-review','0,10 11,12,22,23 * * *',dispatch||' and extract(hour from now() at time zone ''America/Chicago'') in (6,17);');
end $clock$;

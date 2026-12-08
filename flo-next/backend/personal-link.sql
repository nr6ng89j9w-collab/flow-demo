-- Runs in the original Flo project. Only the service role can access the binding.
create table if not exists public.flo_personal_calendar_links (
 next_id uuid primary key, original_id uuid not null unique references auth.users(id) on delete cascade,
 calendar_id text not null check(calendar_id ~ '^[a-f0-9]{64}$')
);
alter table public.flo_personal_calendar_links enable row level security;
revoke all on public.flo_personal_calendar_links from public,anon,authenticated;
grant select,insert,delete on public.flo_personal_calendar_links to service_role;

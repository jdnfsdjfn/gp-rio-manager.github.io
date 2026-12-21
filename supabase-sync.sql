-- Run in the SQL editor of your own Supabase project.
create table if not exists public.gp_rio_sync (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now()
);
alter table public.gp_rio_sync enable row level security;
revoke all on public.gp_rio_sync from anon;
grant select, insert, update on public.gp_rio_sync to authenticated;
create policy "read own workspace" on public.gp_rio_sync for select to authenticated using ((select auth.uid()) = user_id);
create policy "create own workspace" on public.gp_rio_sync for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "update own workspace" on public.gp_rio_sync for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

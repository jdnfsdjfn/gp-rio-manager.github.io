-- Daily business data snapshots. Run once as the project database owner, after gp_rio_sync.
create extension if not exists pg_cron;
create schema if not exists gp_rio_internal;
revoke all on schema gp_rio_internal from public, anon, authenticated;

-- Keep snapshots independent of account and live-row deletion.
create table public.gp_rio_backups (
  user_id uuid not null,
  backup_day date not null,
  kind text not null check (kind in ('initial','daily')),
  created_at timestamptz not null default now(),
  revision bigint not null check (revision > 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  primary key (user_id, backup_day, kind)
);
alter table public.gp_rio_backups enable row level security;
revoke all on public.gp_rio_backups from public, anon, authenticated;
grant select on public.gp_rio_backups to authenticated;
create policy "Read own snapshots" on public.gp_rio_backups for select to authenticated
  using (user_id = (select auth.uid()));

create function gp_rio_internal.save_snapshot(slot text default 'daily')
returns void language plpgsql security invoker set search_path = '' as $$
declare
  vn_day date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if not exists (select from public.gp_rio_sync) then
    raise exception 'No GP RIO ledger available for backup';
  end if;
  insert into public.gp_rio_backups(user_id, backup_day, kind, revision, payload)
    select user_id, vn_day, slot, revision, payload from public.gp_rio_sync
    on conflict (user_id, backup_day, kind) do nothing;
  -- Only the automatic archive expires. Never touch the live data or local files.
  delete from public.gp_rio_backups where backup_day < vn_day - 29;
end;
$$;
revoke all on function gp_rio_internal.save_snapshot(text) from public, anon, authenticated;

-- An immediate backup does not take the place of tonight's snapshot.
select gp_rio_internal.save_snapshot('initial');
-- Supabase pg_cron is in GMT. 16:00 UTC = 23:00 in Vietnam.
select cron.schedule('gp-rio-daily-backup-vn', '0 16 * * *',
                     'select gp_rio_internal.save_snapshot();');
notify pgrst, 'reload schema';

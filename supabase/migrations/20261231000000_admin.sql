-- Admin area: read access to RSVPs and a task board, for listed admins only.
-- Signing up is not enough: a user must also be in private.admins.
create schema if not exists private;

create table private.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table private.admins enable row level security;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.admins where user_id = (select auth.uid())) $$;

revoke all on function private.is_admin() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;

-- RSVPs: read-only. Guests keep going through get_rsvp / submit_rsvp.
grant select on public.invites, public.guests to authenticated;
create policy "admins read invites" on public.invites
  for select to authenticated using ((select private.is_admin()));
create policy "admins read guests" on public.guests
  for select to authenticated using ((select private.is_admin()));

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.tasks (id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 300),
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  target_month date check (extract(day from target_month) = 1),
  due_date date,
  event_day text check (event_day in ('before', 'fri', 'sat', 'sun')),
  assignee text,
  category text,
  essential boolean not null default true,
  cost numeric(10, 2) check (cost >= 0),
  created_at timestamptz not null default now()
);
create index tasks_parent_id_idx on public.tasks (parent_id);
alter table public.tasks enable row level security;
revoke all on public.tasks from anon;
grant select, insert, update, delete on public.tasks to authenticated;
create policy "admins manage tasks" on public.tasks
  for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

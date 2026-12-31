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

-- RSVPs: admins read them and add invitations, but cannot change or delete answers.
-- Guests keep going through get_rsvp / submit_rsvp.
grant select on public.invites, public.guests to authenticated;
create policy "admins read invites" on public.invites
  for select to authenticated using ((select private.is_admin()));
create policy "admins read guests" on public.guests
  for select to authenticated using ((select private.is_admin()));

grant insert (invited_apero, invited_wedding, invited_paella, allow_plus_one) on public.invites to authenticated;
grant insert (invite_token, is_primary, first_name, last_name) on public.guests to authenticated;
create policy "admins add invites" on public.invites
  for insert to authenticated with check ((select private.is_admin()));
create policy "admins add guests" on public.guests
  for insert to authenticated with check ((select private.is_admin()));

-- Adds an invitation and its one or two guests together. Runs with the caller's rights.
create function public.create_invite(
  p_first_name text, p_last_name text, p_first_name2 text, p_last_name2 text,
  p_apero boolean, p_wedding boolean, p_paella boolean, p_plus_one boolean
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_token uuid;
  v_second boolean := coalesce(trim(p_first_name2), '') <> '';
begin
  if coalesce(trim(p_first_name), '') = '' then raise exception 'first name required'; end if;
  if not (p_apero or p_wedding or p_paella) then raise exception 'at least one day required'; end if;
  insert into public.invites (invited_apero, invited_wedding, invited_paella, allow_plus_one)
  values (p_apero, p_wedding, p_paella, p_plus_one or v_second)  -- submit_rsvp needs it to accept two guests
  returning token into v_token;
  insert into public.guests (invite_token, is_primary, first_name, last_name)
  values (v_token, true, left(trim(p_first_name), 100), left(trim(p_last_name), 100));
  if v_second then
    insert into public.guests (invite_token, is_primary, first_name, last_name)
    values (v_token, false, left(trim(p_first_name2), 100), left(trim(p_last_name2), 100));
  end if;
  return v_token;
end $$;
revoke all on function public.create_invite from public, anon;
grant execute on function public.create_invite to authenticated;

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

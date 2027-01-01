-- Task notes, places for the map, and the running order of the weekend.
alter table public.tasks add column notes text;

create table public.places (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  address text,
  notes text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  created_at timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);

create table public.schedule (
  id uuid primary key default gen_random_uuid(),
  day text not null check (day in ('fri', 'sat', 'sun')),
  start_time time,  -- before 06:00 means the night that follows "day"
  title text not null check (length(trim(title)) between 1 and 300),
  notes text,
  place_id uuid references public.places (id) on delete set null,
  owner text,
  vendors text,     -- comma separated
  confirmed boolean not null default false,
  created_at timestamptz not null default now()
);
create index schedule_place_id_idx on public.schedule (place_id);

alter table public.places enable row level security;
alter table public.schedule enable row level security;
revoke all on public.places, public.schedule from anon;
grant select, insert, update, delete on public.places, public.schedule to authenticated;
create policy "admins manage places" on public.places
  for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admins manage schedule" on public.schedule
  for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

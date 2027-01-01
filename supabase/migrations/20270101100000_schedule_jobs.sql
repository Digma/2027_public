-- Jobs to do during a moment: [{"title": "...", "who": "..."}]. An empty "who" still has to be filled.
alter table public.schedule add column jobs jsonb not null default '[]'
  check (jsonb_typeof(jobs) = 'array');

-- When a task last changed status. Null on older tasks: no change since tracking began.
alter table public.tasks add column status_changed_at timestamptz;

create function private.stamp_task_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.status_changed_at := now();
  else
    new.status_changed_at := old.status_changed_at;
  end if;
  return new;
end $$;

create trigger stamp_task_status before insert or update on public.tasks
for each row execute function private.stamp_task_status();

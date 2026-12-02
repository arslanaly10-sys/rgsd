-- Badge + PIN for workers on a shared, Aramco-approved site device (no phone, no email, no personal account).
-- The device is signed in by a supervisor; each worker identifies with their RGS badge and a PIN
-- to see their own hours and agree or query them before the daily diary is co-signed.

alter table workers add column pin_hash text;            -- scrypt$salt$hash, never the PIN
alter table workers add column pin_failed int not null default 0;
alter table workers add column pin_locked_until timestamptz;
alter table workers add column pin_set_at timestamptz;

create table worker_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  worker_id uuid not null references workers(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  day date not null,
  ref text not null,                       -- employee no., as on the timesheet line (clients can't read workers)
  hours numeric(6,2),
  response text not null check (response in ('agree','query')),
  note text,
  device text,
  supervisor_id uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (worker_id, project_id, day)
);
create index worker_ack_project_day on worker_acknowledgements (project_id, day);

alter table worker_acknowledgements enable row level security;
revoke all on worker_acknowledgements from anon;
grant select, insert, update, delete on worker_acknowledgements to authenticated, service_role;
create policy staff_all on worker_acknowledgements for all to authenticated
  using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff());
-- The client sees that each worker confirmed their own hours (evidence for the co-signed diary).
create policy client_read on worker_acknowledgements for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'rgs_app') then
    execute 'grant select, insert, update, delete on public.worker_acknowledgements to rgs_app';
  end if;
end $$;

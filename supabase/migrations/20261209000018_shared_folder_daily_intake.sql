-- Stage 1 of the customer portal (from the 30 Nov call with RGS): runs standalone, no Oracle link needed.
-- RGS drops the day's files (timesheets, work done, materials, delivery notes) into OneSite; they are matched to each
-- project by its number and shown to that project's customer, next to a shared folder of contract documents,
-- invoices, sign-offs and handover certificates.

create table intake_batches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  file_name text not null,
  kind text not null check (kind in ('timesheet','work_done','materials','delivery','document','unknown')),
  status text not null check (status in ('processed','partial','failed')),
  rows int not null default 0,
  accepted int not null default 0,
  rejected int not null default 0,
  log jsonb not null default '[]',          -- [{row, status, message, project}]
  uploaded_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

-- Day-by-day site records shown to the customer: who worked, what materials are on site, what was delivered.
create table site_daily (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('timesheet','materials','delivery')),
  ref text not null,                       -- employee no., material item, or delivery note no. + item
  name text,
  trade text,
  qty numeric(12,2),
  uom text,
  hours numeric(6,2),
  status text,                             -- materials: on_site/damaged/returned; delivery: in/out
  batch_id uuid references intake_batches(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, day, kind, ref)
);
create index site_daily_project_day on site_daily (project_id, day desc);

-- The customer's shared folder: one place for every document both sides rely on.
create table project_files (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  category text not null check (category in ('contract','terms','purchase_order','planning','timesheet','manpower','work_done','materials','delivery_note','invoice','signoff','handover_certificate','other')),
  title text not null,
  storage_path text,
  mime text,
  size_bytes bigint,
  record_date date,
  source text not null default 'upload' check (source in ('upload','intake','system')),
  batch_id uuid references intake_batches(id) on delete set null,
  visible_to_client boolean not null default true,
  generated jsonb,                         -- SAMPLE documents: lines rendered to PDF on download (no stored bytes)
  uploaded_by uuid references profiles(id),
  created_at timestamptz not null default now()
);
create index project_files_project on project_files (project_id, category, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['intake_batches','site_daily','project_files'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
  end loop;
end $$;
create policy client_read on site_daily for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create policy client_read on project_files for select to authenticated using (org_id = app.org() and client_company_id = app.client_company() and visible_to_client);
create trigger audit_project_files after insert or update or delete on project_files for each row execute function app.audit();
create trigger audit_intake_batches after insert or update or delete on intake_batches for each row execute function app.audit();

-- Object store fallback for hosts with a read-only disk (serverless) until Supabase Storage / S3 is configured.
-- Only the server's system role reads it; downloads go through routes that check the owning row with RLS first.
create table file_blobs (
  key text primary key,
  mime text,
  data bytea not null,
  created_at timestamptz not null default now()
);
alter table file_blobs enable row level security;
revoke all on file_blobs from anon, authenticated;
grant all on file_blobs to service_role;
do $$ begin if exists (select 1 from pg_roles where rolname = 'rgs_app') then grant select, insert, update, delete on public.file_blobs to rgs_app; end if; end $$;

-- Co-signed daily site diary: the day's manpower, work, materials, deliveries, delays, permits and safety, signed by
-- RGS and approved or disputed line by line by the client's supervisor. Disputes are settled the same day, not at invoicing.

-- Where each timesheet line came from, and gate/biometric access hours to check it against.
alter table site_daily add column source text not null default 'excel' check (source in ('excel','paper','gate','oracle','field','ocr'));
alter table site_daily drop constraint site_daily_kind_check;
alter table site_daily add constraint site_daily_kind_check check (kind in ('timesheet','materials','delivery','gate'));

create table site_diaries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  day date not null,
  status text not null default 'draft' check (status in ('draft','submitted','approved','disputed')),
  weather text,
  summary text,
  rgs_signed_by uuid references profiles(id),
  rgs_signed_name text,
  rgs_signed_at timestamptz,
  client_signed_by uuid references profiles(id),
  client_signed_name text,
  client_signed_at timestamptz,
  client_comment text,
  created_at timestamptz not null default now(),
  unique (project_id, day)
);

create table diary_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  diary_id uuid not null references site_diaries(id) on delete cascade,
  section text not null check (section in ('manpower','work','materials','deliveries','delays','permits','safety')),
  ref text,
  text text not null,
  qty numeric(12,2),
  uom text,
  hours numeric(6,2),
  gate_hours numeric(6,2),          -- manpower: hours the gate/biometric system saw, when available
  cause text check (cause in ('permit','weather','client','material','rgs','other')),   -- delays
  source text,
  status text not null default 'pending' check (status in ('pending','approved','disputed','resolved')),
  dispute_reason text,
  disputed_by uuid references profiles(id),
  resolution text,
  sort int not null default 0
);
create index diary_lines_diary on diary_lines (diary_id, section, sort);

do $$
declare t text;
begin
  foreach t in array array['site_diaries','diary_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
  end loop;
end $$;
-- Clients see their own diaries only once RGS has submitted them, and may update them (approve / dispute / sign); the app checks the role.
create policy client_read on site_diaries for select to authenticated using (org_id = app.org() and client_company_id = app.client_company() and status <> 'draft');
create policy client_update on site_diaries for update to authenticated using (org_id = app.org() and client_company_id = app.client_company() and status <> 'draft') with check (org_id = app.org() and client_company_id = app.client_company());
create policy client_read on diary_lines for select to authenticated using (org_id = app.org() and client_company_id = app.client_company() and exists (select 1 from site_diaries d where d.id = diary_id and d.status <> 'draft'));
create policy client_update on diary_lines for update to authenticated using (org_id = app.org() and client_company_id = app.client_company() and exists (select 1 from site_diaries d where d.id = diary_id and d.status <> 'draft')) with check (org_id = app.org() and client_company_id = app.client_company());
create trigger audit_site_diaries after insert or update or delete on site_diaries for each row execute function app.audit();
create trigger audit_diary_lines after insert or update or delete on diary_lines for each row execute function app.audit();

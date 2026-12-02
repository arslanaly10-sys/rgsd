-- Signature modules: corrosion-under-insulation sensors, material tracking from purchase to signed delivery,
-- and site gate competency checks by badge.

-- CUI: sensors embedded under insulation report moisture and pipe temperature.
create table cui_sensors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  area_id uuid references project_areas(id) on delete set null,
  tag text not null unique,                 -- e.g. CUI-SDR-014
  location text not null,
  line_service text,                        -- e.g. 12 in steam, 8 in crude
  installed_at date,
  created_at timestamptz not null default now()
);
create table cui_readings (
  sensor_id uuid not null references cui_sensors(id) on delete cascade,
  at timestamptz not null,
  moisture_pct numeric(5,2) not null,       -- relative moisture inside the insulation system
  temp_c numeric(6,2) not null,             -- pipe surface temperature
  primary key (sensor_id, at)
);

-- Material from purchase to the site, delivery signed on the handheld.
create table material_shipments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid references client_companies(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  site_id uuid references sites(id) on delete set null,
  ref text not null unique,                 -- shipment / DN number
  po_no text,                               -- Oracle PO (read-only, from the nightly export)
  supplier text,
  item text not null,
  qty numeric(12,2) not null,
  uom text,
  stage text not null check (stage in ('ordered','received_yard','dispatched','delivered')),
  ordered_at date, received_at timestamptz, dispatched_at timestamptz, delivered_at timestamptz, eta date,
  vehicle text,
  signed_by_name text,
  signed_via text check (signed_via in ('handheld','nfc_badge','paper','portal')),
  created_at timestamptz not null default now()
);

-- Badge at the site gate: allowed only with valid, verified certificates for that site.
create table gate_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  worker_id uuid references workers(id) on delete set null,
  badge text not null,
  result text not null check (result in ('allowed','denied')),
  reasons text[] not null default '{}',
  reader text not null default 'nfc',
  checked_at timestamptz not null default now(),
  checked_by uuid references profiles(id)
);

do $$
declare t text;
begin
  foreach t in array array['cui_sensors','material_shipments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
    execute format('create policy client_read on public.%I for select to authenticated using (org_id = app.org() and client_company_id = app.client_company())', t);
  end loop;
end $$;
alter table cui_readings enable row level security;
revoke all on cui_readings from anon;
grant select, insert on cui_readings to authenticated, service_role;
create policy read_via_sensor on cui_readings for select to authenticated using (exists (select 1 from cui_sensors s where s.id = sensor_id));
create policy staff_insert on cui_readings for insert to authenticated with check (app.is_staff());
alter table gate_checks enable row level security;
revoke all on gate_checks from anon;
grant select, insert on gate_checks to authenticated, service_role;
create policy staff_all on gate_checks for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff());
create trigger audit_material_shipments after insert or update or delete on material_shipments for each row execute function app.audit();

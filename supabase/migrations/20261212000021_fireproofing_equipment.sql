-- All RGS lines: fireproofing becomes a fourth service line; access equipment (mast climbers, hoists, cradles,
-- V-Deck suspended platforms) and slab shoring get their own register with statutory checks.

do $$
declare t text;
begin
  foreach t in array array['rate_items','project_areas','checklist_templates','metrics_daily'] loop
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_service_line_check');
    execute format('alter table public.%I add constraint %I check (service_line in (''scaffolding'',''waterproofing'',''insulation'',''fireproofing''))', t, t || '_service_line_check');
  end loop;
end $$;

create table equipment (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  kind text not null check (kind in ('mast_climber','hoist','cradle','v_deck','shoring')),
  tag_no text not null unique,              -- e.g. MCL-0001, HST-0002, CRD-0003, VDK-0004, SHR-0005
  make text, model text, serial text,
  rfid_epc text unique, nfc_uid text unique,
  rated_load_kg int,
  height_m numeric(7,2),
  location_desc text,
  status text not null default 'in_service' check (status in ('installing','in_service','out_of_service','dismantled')),
  installed_at date,
  last_daily_check date,
  thorough_exam_due date,                    -- 6-monthly thorough examination (lifting equipment) / pour check (shoring)
  load_test_at date,
  operator_cert text,                        -- e.g. IPAF 3a/3b, mast climber operator
  notes text,
  created_at timestamptz not null default now()
);
create table equipment_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  equipment_id uuid not null references equipment(id) on delete cascade,
  kind text not null check (kind in ('daily','weekly','thorough_examination','load_test','pour_signoff','striking','installation','dismantling')),
  result text not null check (result in ('pass','fail')),
  checked_by uuid references profiles(id),
  checked_at timestamptz not null default now(),
  checklist jsonb not null default '[]',
  notes text,
  reader text                                -- how the item was identified: uhf_rfid, nfc, laser_barcode, manual
);
create index equipment_checks_eq on equipment_checks (equipment_id, checked_at desc);

do $$
declare t text;
begin
  foreach t in array array['equipment','equipment_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
    execute format('create policy client_read on public.%I for select to authenticated using (org_id = app.org() and client_company_id = app.client_company())', t);
  end loop;
end $$;
create trigger audit_equipment after insert or update or delete on equipment for each row execute function app.audit();
create trigger audit_equipment_checks after insert or update or delete on equipment_checks for each row execute function app.audit();

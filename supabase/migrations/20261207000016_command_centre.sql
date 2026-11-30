-- Command centre: a daily fact table per site and service line (the warehouse grain Power BI reads), and report schedules.
create table metrics_daily (
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  day date not null,
  service_line text not null check (service_line in ('scaffolding','waterproofing','insulation')),
  invoiced numeric(14,2) not null default 0,
  collected numeric(14,2) not null default 0,
  earned_value numeric(14,2) not null default 0,   -- value of work installed that day (qty × rate)
  planned_value numeric(14,2) not null default 0,  -- value the baseline programme expected that day
  manhours numeric(10,1) not null default 0,
  headcount int not null default 0,
  saudi_headcount int not null default 0,
  inspections int not null default 0,
  tags_green int not null default 0,
  tags_yellow int not null default 0,
  tags_red int not null default 0,
  findings_open int not null default 0,
  near_misses int not null default 0,
  recordables int not null default 0,
  source text not null default 'live' check (source in ('live','sample')),
  primary key (site_id, day, service_line)
);
create index metrics_daily_org_day on metrics_daily (org_id, day);

create table report_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid references client_companies(id) on delete cascade,
  owner_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('daily_site','weekly_exec','board_pack')),
  site_id uuid references sites(id) on delete cascade,
  cadence text not null,              -- daily | weekly:<0-6> | monthly:<1-28>
  send_at text not null default '06:00',
  channel text not null default 'email' check (channel in ('email','whatsapp')),
  recipients text[] not null default '{}',
  enabled boolean not null default true,
  last_sent_at timestamptz,
  created_at timestamptz not null default now()
);

alter table metrics_daily enable row level security;
alter table report_schedules enable row level security;
revoke all on metrics_daily, report_schedules from anon;
grant select on metrics_daily to authenticated;
grant all on metrics_daily to service_role;
grant select, insert, update, delete on report_schedules to authenticated, service_role;
create policy staff_read on metrics_daily for select to authenticated using (org_id = app.org() and app.is_staff());
create policy client_read on metrics_daily for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create policy staff_all on report_schedules for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff());
create policy client_own on report_schedules for all to authenticated using (org_id = app.org() and client_company_id = app.client_company()) with check (org_id = app.org() and client_company_id = app.client_company() and owner_id = app.uid());
create trigger audit_report_schedules after insert or update or delete on report_schedules for each row execute function app.audit();
-- The nightly refresh writes today's facts as the system role; users only read them.
do $$ begin if exists (select 1 from pg_roles where rolname = 'rgs_app') then grant select, insert, update, delete on public.metrics_daily to rgs_app; end if; end $$;

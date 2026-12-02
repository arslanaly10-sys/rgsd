-- Customer experience: the asset owner's view when RGS works under an EPC, partner companies (equipment makers,
-- third-party examiners) with a scoped portal, and contracts split into searchable clauses.

-- When RGS is a subcontractor, client_company_id is the EPC (contract party) and owner_company_id is the asset owner.
alter table projects add column owner_company_id uuid references client_companies(id) on delete set null;
-- Partners are companies too; their users only see what is shared with them.
alter table client_companies add column kind text not null default 'client' check (kind in ('client','partner'));

create table partner_scopes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  partner_company_id uuid not null references client_companies(id) on delete cascade,
  equipment_id uuid references equipment(id) on delete cascade,
  project_id uuid references projects(id) on delete cascade,
  can_upload boolean not null default true,
  created_at timestamptz not null default now(),
  check (equipment_id is not null or project_id is not null)
);

create table contract_clauses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  clause_no text not null,
  title text not null,
  body text not null,
  tsv tsvector generated always as (to_tsvector('english', clause_no || ' ' || title || ' ' || body)) stored,
  unique (project_id, clause_no)
);
create index contract_clauses_tsv on contract_clauses using gin (tsv);

do $$
declare t text;
begin
  foreach t in array array['partner_scopes','contract_clauses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
  end loop;
end $$;
create policy client_read on contract_clauses for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create policy partner_read on partner_scopes for select to authenticated using (org_id = app.org() and partner_company_id = app.client_company());

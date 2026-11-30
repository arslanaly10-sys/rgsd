-- Multi-client onboarding, a trust ladder that decides how deeply each client is interlinked, CRM, and ERP/SSO connectors.

-- Trust ladder: 1 Pilot · 2 Project partner · 3 Integrated · 4 Strategic. The level decides what is shared and connected.
alter table client_companies add column trust_level int not null default 2 check (trust_level between 1 and 4);
alter table client_companies add column trust_since timestamptz not null default now();
alter table client_companies add column onboarding_status text not null default 'live' check (onboarding_status in ('invited','in_progress','live','paused'));
alter table client_companies add column vendor_code text;            -- RGS's supplier number in the client's ERP (e.g. Aramco vendor no.)
alter table client_companies add column email_domain text;           -- for SSO home-realm discovery
alter table client_companies add column sso jsonb not null default '{}';        -- {protocol: saml|oidc, issuer, metadata_url, client_id, enforced}; no secrets
alter table client_companies add column branding jsonb not null default '{}';   -- {display_name, accent, logo_text}
alter table client_companies add column dsa_signed_at timestamptz;   -- data-sharing agreement
alter table client_companies add column dsa_version text;

create table trust_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  from_level int not null,
  to_level int not null,
  reason text not null,
  evidence jsonb not null default '{}',
  decided_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

-- CRM: opportunities from tender portals, Ariba events, referrals and inbound channels, through to won clients.
create table crm_opportunities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid references client_companies(id) on delete set null,
  ref text not null,
  account_name text not null,
  title text not null,
  stage text not null default 'lead' check (stage in ('lead','qualified','tender','submitted','negotiation','won','lost')),
  value numeric(14,2) not null default 0,
  probability int not null default 10 check (probability between 0 and 100),
  service_lines text[] not null default '{}',
  source text not null default 'referral' check (source in ('aramco_ariba','etimad','tender_portal','referral','inbound','existing_client')),
  tender_ref text,
  close_date date,
  owner_id uuid references profiles(id),
  next_step text,
  lost_reason text,
  external_ids jsonb not null default '{}',   -- {salesforce: '006…', hubspot: '…'}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, ref)
);
create table crm_activities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  opportunity_id uuid not null references crm_opportunities(id) on delete cascade,
  kind text not null check (kind in ('call','meeting','email','site_visit','stage_change','note')),
  body text not null,
  by_id uuid references profiles(id),
  created_at timestamptz not null default now()
);

-- Connectors. Credentials never live here: they are vault references (secret names) resolved server-side.
create table connectors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid references client_companies(id) on delete cascade,   -- null = RGS's own systems
  kind text not null,
  category text not null check (category in ('erp','procurement','crm','identity','analytics')),
  name text not null,
  status text not null default 'not_connected' check (status in ('not_connected','sandbox','connected','error','paused')),
  config jsonb not null default '{}',          -- endpoint, tenant, company code, secret_ref (name only)
  mapping jsonb not null default '[]',         -- [{onesite, external, transform}]
  direction text not null default 'both' check (direction in ('push','pull','both')),
  last_sync_at timestamptz,
  created_at timestamptz not null default now()
);
create table connector_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  connector_id uuid not null references connectors(id) on delete cascade,
  entity text not null,
  direction text not null,
  records int not null default 0,
  ok int not null default 0,
  failed int not null default 0,
  log jsonb not null default '[]',             -- [{ref, status, message, external_id}]
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  started_by uuid references profiles(id)
);

do $$
declare t text;
begin
  foreach t in array array['trust_events','crm_opportunities','crm_activities','connectors','connector_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff())', t);
  end loop;
end $$;
-- Clients see their own trust history and their own connectors (read-only); CRM stays RGS-internal.
create policy client_read on trust_events for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create policy client_read on connectors for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create trigger audit_trust_events after insert or update or delete on trust_events for each row execute function app.audit();
create trigger audit_connectors after insert or update or delete on connectors for each row execute function app.audit();
create trigger audit_crm_opportunities after insert or update or delete on crm_opportunities for each row execute function app.audit();

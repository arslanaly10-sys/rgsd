-- Restricted-area field flow: camera-free tag reading (UHF RFID, NFC, BLE, laser barcode), site edge nodes,
-- and a tamper-evident, signed, hash-chained field ledger synced from the edge to the cloud.

-- Tag registry: every scaffold can carry a UHF RFID inlay (EPC) and an NFC tag (UID) besides its printed tag/QR.
alter table scaffolds add column rfid_epc text unique;
alter table scaffolds add column nfc_uid text unique;

-- Zone classification decides what the field app may do on site.
alter table sites add column zone text not null default 'open' check (zone in ('open','restricted','hazardous'));
alter table sites add column camera_allowed boolean not null default true;

-- Worker access badges (BLE beacon / NFC badge) for presence and mustering.
alter table workers add column badge_uid text unique;

-- Edge nodes: an intrinsically-safe server on site (or in the site office) that the handhelds talk to over the
-- site LAN. It signs every record with its own ed25519 key and syncs to the cloud when a link is available.
create table edge_nodes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  name text not null,
  hardware text,
  public_key text not null,          -- base64 raw ed25519 public key
  mode text not null default 'virtual' check (mode in ('virtual','physical')),
  status text not null default 'active' check (status in ('active','revoked')),
  last_seq bigint not null default 0,
  last_hash text not null default 'GENESIS',
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  created_at timestamptz not null default now()
);
-- Private keys of virtual (cloud-hosted) nodes only. Physical nodes keep theirs in their TPM; never stored here.
create table edge_node_keys (
  edge_node_id uuid primary key references edge_nodes(id) on delete cascade,
  private_key text not null           -- base64 PKCS#8 DER
);

create table field_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  client_company_id uuid not null references client_companies(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  edge_node_id uuid not null references edge_nodes(id) on delete cascade,
  seq bigint not null,
  kind text not null check (kind in ('tag_read','inspection','zone_entry','zone_exit','muster_start','muster_checkin','muster_clear','node_boot')),
  reader text not null check (reader in ('uhf_rfid','nfc','ble','laser_barcode','manual','system')),
  device_id text,
  badge_id text,
  tag_ref text,
  scaffold_id uuid references scaffolds(id) on delete set null,
  inspection_id uuid references inspections(id) on delete set null,
  payload jsonb not null default '{}',
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  outcome text,                       -- cloud processing result: 'ok', 'rejected: <reason>' (derived, not part of the signed record)
  prev_hash text not null,
  hash text not null unique,
  signature text not null,
  unique (edge_node_id, seq)
);
create index field_events_site_idx on field_events (site_id, recorded_at desc);
create index field_events_badge_idx on field_events (badge_id, recorded_at desc) where badge_id is not null;

-- Append-only: the ledger can be added to, never changed. (A superuser can still bypass this; the hash chain and
-- signatures are what make such tampering detectable.)
create or replace function app.field_events_append_only() returns trigger language plpgsql as $$
begin
  -- Purging a whole tenant (offboarding, or re-seeding a demo) is the only delete allowed. App users have no delete grant on this table or on organizations.
  if tg_op = 'DELETE' and current_setting('app.allow_purge', true) = 'on' then return old; end if;
  if tg_op = 'UPDATE' and new.hash = old.hash and new.signature = old.signature and new.payload = old.payload and new.seq = old.seq and new.kind = old.kind and new.recorded_at = old.recorded_at and new.prev_hash = old.prev_hash and new.tag_ref is not distinct from old.tag_ref and new.badge_id is not distinct from old.badge_id then
    return new; -- only derived links (scaffold_id, inspection_id, outcome) may be filled in after processing
  end if;
  raise exception 'field_events is append-only';
end $$;
create trigger field_events_append_only before update or delete on field_events for each row execute function app.field_events_append_only();

do $$
declare t text;
begin
  foreach t in array array['edge_nodes','edge_node_keys','field_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
grant select, insert, update on public.edge_nodes to authenticated, service_role;
grant select, insert, update on public.field_events to authenticated, service_role;
grant all on public.edge_node_keys to service_role; -- no grant to authenticated: keys are never readable through the app's user role
create policy staff_all on edge_nodes for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff());
create policy client_read on edge_nodes for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create policy staff_read on field_events for select to authenticated using (org_id = app.org() and app.is_staff());
create policy client_read on field_events for select to authenticated using (org_id = app.org() and client_company_id = app.client_company());
create trigger audit_edge_nodes after insert or update or delete on edge_nodes for each row execute function app.audit();
-- Hosted deployments connect as a dedicated login role for system work (withSystem). It needs the virtual nodes' keys;
-- the authenticated role (used for every user request) still has no access to them.
do $$ begin if exists (select 1 from pg_roles where rolname = 'rgs_app') then grant select, insert, update, delete on public.edge_node_keys to rgs_app; end if; end $$;

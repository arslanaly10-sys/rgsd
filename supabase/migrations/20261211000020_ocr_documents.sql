-- Paper on site: photos or scans of timesheets, delivery notes, permits and inspection forms are read by AI, checked by a
-- person where the reading is uncertain, then applied like the daily files.
create table ocr_documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  kind text not null check (kind in ('timesheet','delivery_note','permit','inspection_form','unknown')),
  status text not null default 'needs_review' check (status in ('needs_review','applied','rejected')),
  file_name text not null,
  storage_path text not null,
  mime text not null,
  extracted jsonb not null,            -- {header: {field: {value, confidence}}, rows: [{cells: {...}, confidence}], quality, model, mode}
  low_confidence int not null default 0,
  applied_rows int,
  uploaded_by uuid references profiles(id),
  reviewed_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
alter table ocr_documents enable row level security;
revoke all on ocr_documents from anon;
grant select, insert, update, delete on ocr_documents to authenticated, service_role;
create policy staff_all on ocr_documents for all to authenticated using (org_id = app.org() and app.is_staff()) with check (org_id = app.org() and app.is_staff());
create trigger audit_ocr_documents after insert or update or delete on ocr_documents for each row execute function app.audit();

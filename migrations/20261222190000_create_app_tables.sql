-- The tables live in their own schema, so that Amplify's public data API never serves them.
-- Only the app's server reads and writes them.
create schema app;

-- An anonymous person using the demo. The browser holds the token, and only its hash is stored.
create table app.visitor (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  active_patient_id uuid,
  -- A sandbox sign-in that hasn't come back yet.
  launch jsonb,
  created_at timestamptz not null default now()
);
create index visitor_created_at on app.visitor (created_at);

-- Bundled demo patients have a demo_key and no owner, and every visitor can read them.
-- A patient imported from a sandbox EHR belongs to the visitor who connected it.
create table app.patient (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references app.visitor (id) on delete cascade,
  demo_key text unique,
  given_name text not null,
  family_name text not null,
  birth_date date,
  gender text not null default '',
  -- The day that a demo patient's dates were last moved to.
  demo_day date,
  constraint patient_is_demo_or_owned check ((owner_id is null) <> (demo_key is null))
);
create index patient_owner on app.patient (owner_id);

alter table app.visitor
  add foreign key (active_patient_id) references app.patient (id) on delete set null;
create index visitor_active_patient on app.visitor (active_patient_id);

-- One organization that shares records for a patient.
create table app.connection (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references app.patient (id) on delete cascade,
  name text not null,
  specialty text not null default '',
  position integer not null default 0,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz not null default now(),
  unique (patient_id, name)
);

-- A FHIR R4 resource. "raw" is the resource as received. The other columns are read from it, so
-- that the app can filter and sort without parsing JSON.
create table app.record (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references app.connection (id) on delete cascade,
  resource_type text not null,
  fhir_id text not null,
  category text not null,
  title text not null,
  code text not null default '',
  status text not null default '',
  date date,
  -- FHIR allows "2019" and "2019-03", so keep what was written for display.
  date_text text not null default '',
  value double precision,
  value_text text not null default '',
  unit text not null default '',
  range_low double precision,
  range_high double precision,
  flag text not null default '',
  -- False for a result that belongs to a panel: the panel is the row in the list.
  listed boolean not null,
  raw jsonb not null,
  unique (connection_id, resource_type, fhir_id)
);
create index record_list on app.record (connection_id, category, date desc);

-- Access that a visitor gave through SMART on FHIR. The app encrypts the tokens.
create table app.smart_grant (
  connection_id uuid primary key references app.connection (id) on delete cascade,
  provider text not null,
  fhir_patient_id text not null,
  access_token_encrypted text not null,
  refresh_token_encrypted text not null default '',
  expires_at timestamptz not null
);

-- One request to Claude, kept to enforce the monthly spending cap. Holds no content.
create table app.ai_call (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  -- The highest possible cost until the call ends, then the actual cost.
  cost_usd numeric(10, 6) not null
);
create index ai_call_created_at on app.ai_call (created_at);

-- Answers about the shared demo patients, so that repeated questions cost nothing.
create table app.ai_answer (
  key text primary key,
  result jsonb not null,
  expires_at timestamptz not null
);

create table app.rate_limit (
  key text primary key,
  count integer not null,
  expires_at timestamptz not null
);

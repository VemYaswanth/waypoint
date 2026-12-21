-- Waypoint schema. "app" holds the portal's records. "delivery" holds Gmail credentials and sync state and is
-- readable only by the delivery service (see db/grants.sql).
create schema app;
create schema delivery;

create table app.owner (
  id int primary key default 1 check (id = 1),
  name text not null default '',
  email text not null default '',
  password_hash text,
  created_at timestamptz not null default now()
);
create table app.sessions (
  token_hash text primary key,
  method text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table app.sign_in_attempts (at timestamptz not null default now(), ok boolean not null);
create index on app.sign_in_attempts (at);
create table app.settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());

-- Work history: the one source of facts. Imported entries stay unconfirmed until the owner checks them.
create table app.evidence (
  id uuid primary key default gen_random_uuid(),
  employer text not null,
  role text not null,
  kind text not null check (kind in ('work', 'internship')),
  starts_on date,
  ends_on date,
  location text not null default '',
  skills text[] not null default '{}',
  proof text not null default '',
  confirmed boolean not null default false,
  review_note text not null default '',
  origin text not null default 'manual',
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create table app.profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  titles text[] not null default '{}',
  summary text not null default '',
  skills text[] not null default '{}',
  countries text[] not null default '{}',
  version int not null default 1,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table app.profile_evidence (
  profile_id uuid not null references app.profiles on delete cascade,
  evidence_id uuid not null references app.evidence on delete cascade,
  position int not null default 0,
  primary key (profile_id, evidence_id)
);
create table app.resume_files (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references app.profiles on delete cascade,
  filename text not null,
  sha256 text not null,
  bytes int not null,
  created_at timestamptz not null default now()
);

create table app.countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  pinned boolean not null default true,
  position int not null default 0,
  preferred_profile uuid references app.profiles on delete set null,
  work_status text not null default 'unknown'
    check (work_status in ('unknown', 'authorized', 'authorized_limited', 'needs_sponsorship')),
  work_note text not null default '',
  work_status_on date,
  updated_at timestamptz not null default now()
);
create table app.visa_routes (
  id uuid primary key default gen_random_uuid(),
  country text not null check (country ~ '^[A-Z]{2}$'),
  name text not null,
  url text not null,
  conditions text not null default '',
  source_text text not null default '',
  open_questions text not null default '',
  reviewed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app.searches (
  id uuid primary key default gen_random_uuid(),
  filters jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'partial', 'failed')),
  result jsonb not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create table app.jobs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  employer text not null default '',
  country text check (country ~ '^[A-Z]{2}$'),
  location text not null default '',
  work_mode text not null default 'unknown' check (work_mode in ('unknown', 'remote', 'hybrid', 'onsite')),
  description text not null default '',
  skills text[] not null default '{}',
  required_months int check (required_months between 0 and 600),
  salary text not null default '',
  sponsorship text not null default 'unclear' check (sponsorship in ('offered', 'unclear', 'unavailable')),
  sponsorship_quote text not null default '',
  apply_url text not null default '',
  posted_on date,
  closes_on date,
  opening text not null default 'unverified' check (opening in ('open', 'closed', 'unverified')),
  opening_note text not null default '',
  retrieved_at timestamptz not null default now(),
  verified_at timestamptz,
  stage text not null default 'new' check (stage in ('new', 'needs_approval', 'applied', 'interview', 'offer', 'closed')),
  saved boolean not null default false,
  dismissed boolean not null default false,
  notes text not null default '',
  search_id uuid references app.searches on delete set null,
  possible_duplicate_of uuid references app.jobs on delete set null,
  origin text not null default 'manual',
  owner_edited text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on app.jobs (country, stage);
create index on app.jobs (search_id);
create table app.job_sources (
  id bigserial primary key,
  job_id uuid not null references app.jobs on delete cascade,
  url text not null,
  canonical_url text not null unique,
  source_key text unique,
  label text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index on app.job_sources (job_id);

create table app.events (
  id bigserial primary key,
  job_id uuid not null references app.jobs on delete cascade,
  kind text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index on app.events (job_id, at);

create table app.comparisons (
  job_id uuid not null references app.jobs on delete cascade,
  profile_id uuid not null references app.profiles on delete cascade,
  profile_version int not null,
  status text not null default 'queued' check (status in ('queued', 'done', 'failed')),
  result jsonb not null default '{}',
  error text,
  at timestamptz not null default now(),
  primary key (job_id, profile_id)
);

-- Gmail threads the owner's label or a linked job let in.
create table app.threads (
  id text primary key,
  job_id uuid references app.jobs on delete set null,
  link_state text not null default 'review' check (link_state in ('linked', 'review', 'ignored')),
  link_reason text not null default '',
  candidates uuid[] not null default '{}',
  subject text not null default '',
  counterpart text not null default '',
  last_message_at timestamptz,
  unread boolean not null default true
);
create table app.messages (
  id text primary key,
  thread_id text not null references app.threads on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  sender text not null default '',
  reply_to text not null default '',
  recipient text not null default '',
  subject text not null default '',
  excerpt text not null default '',
  rfc_message_id text not null default '',
  refs text not null default '',
  sent_at timestamptz not null
);
create index on app.messages (thread_id, sent_at);

-- Drafts and their versions. A version never changes once written; an edit writes the next one.
create table app.drafts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('application', 'email')),
  job_id uuid references app.jobs on delete cascade,
  profile_id uuid references app.profiles on delete set null,
  profile_version int,
  thread_id text references app.threads on delete set null,
  current_version int not null default 0,
  status text not null default 'open' check (status in ('open', 'done', 'discarded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on app.drafts (job_id);
create unique index one_open_application on app.drafts (job_id) where kind = 'application' and status = 'open';
create table app.draft_versions (
  draft_id uuid not null references app.drafts on delete cascade,
  version int not null,
  content jsonb not null,
  destination text not null,
  sha256 text not null,
  origin text not null default 'owner',
  created_at timestamptz not null default now(),
  primary key (draft_id, version)
);

-- One approval = one decision about one version and one destination, executed at most once.
create table app.approvals (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('application', 'email')),
  draft_id uuid not null,
  version int not null,
  destination text not null,
  sha256 text not null,
  status text not null default 'approved'
    check (status in ('approved', 'executing', 'done', 'unknown', 'failed', 'invalidated')),
  decided_at timestamptz not null default now(),
  executing_at timestamptz,
  finished_at timestamptz,
  provider_id text,
  receipt text not null default '',
  note text not null default '',
  foreign key (draft_id, version) references app.draft_versions (draft_id, version) on delete cascade
);
create unique index one_live_approval on app.approvals (draft_id)
  where status in ('approved', 'executing', 'done', 'unknown');

create table app.tasks (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references app.jobs on delete cascade,
  title text not null,
  due_on date not null,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index on app.tasks (due_on) where done_at is null;

create table app.work_queue (
  id bigserial primary key,
  lane text not null check (lane in ('worker', 'delivery')),
  kind text not null,
  payload jsonb not null default '{}',
  dedupe text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on app.work_queue (lane, id) where status = 'queued';
create unique index queued_once on app.work_queue (lane, kind, dedupe) where status = 'queued' and dedupe is not null;

create table app.integrations (
  name text primary key check (name in ('gemini', 'codex', 'gmail')),
  status text not null default 'not_connected'
    check (status in ('not_connected', 'connecting', 'connected', 'needs_reconnect', 'error')),
  detail jsonb not null default '{}',
  message text not null default '',
  checked_at timestamptz
);
insert into app.integrations (name) values ('gemini'), ('codex'), ('gmail');
create table app.oauth_states (state_hash text primary key, scopes text not null, expires_at timestamptz not null);
create table app.usage_days (day date not null, name text not null, count int not null default 0, primary key (day, name));

create table delivery.credentials (name text primary key, sealed text not null, updated_at timestamptz not null default now());
create table delivery.sync_state (id int primary key default 1 check (id = 1), history_id text, label_id text, last_full_at timestamptz, last_at timestamptz);

-- History cannot be rewritten: events and draft versions are insert-only. (Moving an event to another job is allowed
-- so two copies of one vacancy can be merged.)
create function app.no_rewrite() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'events' then
    if new.id = old.id and new.kind = old.kind and new.detail = old.detail and new.at = old.at then return new; end if;
  end if;
  raise exception '% rows cannot be changed', tg_table_name;
end $$;
create trigger events_fixed before update on app.events for each row execute function app.no_rewrite();
create trigger versions_fixed before update on app.draft_versions for each row execute function app.no_rewrite();

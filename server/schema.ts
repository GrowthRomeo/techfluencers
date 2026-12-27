// Forward-only migrations. Append a new entry; never edit one that has shipped.
// Statements are split on ";\n".
//
// Levels:
//   global        creators, keywords           the master lists
//   organization  org_creators, org_keywords   links to the master rows, never copies
//                 campaigns > projects         always belong to one organization

export const MIGRATIONS = [
`
create extension if not exists pg_trgm;

create table app_settings (key text primary key, value jsonb not null);

create table users (
  id int generated always as identity primary key,
  email text not null, name text not null default '',
  role text not null default 'member' check (role in ('admin','member')),
  salt text not null, verifier text not null, vault_wrap text not null,
  totp_enc text, totp_enabled boolean not null default false, totp_last_step int not null default 0,
  must_change_password boolean not null default false,
  failed_attempts int not null default 0, locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_email on users (lower(email));

create table sessions (
  token_hash text primary key,
  user_id int not null references users on delete cascade,
  mfa_ok boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table api_tokens (
  id int generated always as identity primary key,
  user_id int not null references users on delete cascade,
  name text not null, token_hash text not null unique, scope text not null check (scope in ('read','write','send')),
  created_at timestamptz not null default now(), last_used_at timestamptz
);

create table integrations (
  id text primary key, secret_enc text not null, hint text not null default '',
  updated_at timestamptz not null default now()
);

create table organizations (
  id int generated always as identity primary key,
  name text not null, website text, notes text not null default '', is_sample boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index organizations_name on organizations (lower(name));

create table keywords (
  id int generated always as identity primary key,
  term text not null,
  parent_id int references keywords on delete set null,
  created_at timestamptz not null default now(),
  check (parent_id is distinct from id)
);
create unique index keywords_term on keywords (lower(term));
create index keywords_parent on keywords (parent_id);

create table org_keywords (
  org_id int not null references organizations on delete cascade,
  keyword_id int not null references keywords on delete cascade,
  created_at timestamptz not null default now(),
  primary key (org_id, keyword_id)
);
create index org_keywords_keyword on org_keywords (keyword_id);

create table creators (
  id int generated always as identity primary key,
  name text not null, headline text not null default '', bio text not null default '',
  location text not null default '', website text, avatar_url text, company text not null default '',
  notes text not null default '', starred boolean not null default false,
  do_not_contact boolean not null default false,
  source text not null default 'manual',
  max_followers int, best_engagement double precision, last_post_at timestamptz,
  platforms text[] not null default '{}', search_text text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index creators_followers on creators (coalesce(max_followers, -1) desc, id desc);
create index creators_name on creators (lower(name), id);
create index creators_recent on creators (id desc);
create index creators_engagement on creators (coalesce(best_engagement, -1) desc, id desc);
create index creators_platforms on creators using gin (platforms);
create index creators_search on creators using gin (search_text gin_trgm_ops);

create table creator_profiles (
  id int generated always as identity primary key,
  creator_id int not null references creators on delete cascade,
  platform text not null, handle text not null, url text not null, external_id text,
  followers int, avg_engagement double precision, avg_likes double precision, avg_comments double precision, avg_views double precision,
  posts_per_month double precision, last_post_at timestamptz,
  enriched_at timestamptz, enrich_source text, enrich_error text,
  created_at timestamptz not null default now()
);
create unique index creator_profiles_handle on creator_profiles (platform, lower(handle));
create index creator_profiles_creator on creator_profiles (creator_id);

create table creator_keywords (
  creator_id int not null references creators on delete cascade,
  keyword_id int not null references keywords on delete cascade,
  source text not null default 'manual' check (source in ('manual','search')),
  evidence_url text, evidence_title text, platform text,
  created_at timestamptz not null default now(),
  primary key (creator_id, keyword_id)
);
create index creator_keywords_keyword on creator_keywords (keyword_id, creator_id);

create table org_creators (
  org_id int not null references organizations on delete cascade,
  creator_id int not null references creators on delete cascade,
  added_at timestamptz not null default now(),
  primary key (org_id, creator_id)
);
create index org_creators_creator on org_creators (creator_id);

create table contacts (
  id int generated always as identity primary key,
  creator_id int not null references creators on delete cascade,
  kind text not null check (kind in ('email','phone')),
  value_enc text not null, value_hash text not null, source text not null default 'manual', confidence text,
  created_at timestamptz not null default now(),
  unique (creator_id, value_hash)
);

create table creator_rates (
  id int generated always as identity primary key,
  creator_id int not null references creators on delete cascade,
  platform text, label text not null, amount_cents int not null check (amount_cents >= 0), currency text not null default 'USD',
  created_at timestamptz not null default now()
);
create index creator_rates_creator on creator_rates (creator_id);

create table groups (
  id int generated always as identity primary key,
  org_id int references organizations on delete cascade,
  name text not null, created_at timestamptz not null default now()
);
create table group_members (
  group_id int not null references groups on delete cascade,
  creator_id int not null references creators on delete cascade,
  primary key (group_id, creator_id)
);
create index group_members_creator on group_members (creator_id);

create table campaigns (
  id int generated always as identity primary key,
  org_id int not null references organizations on delete cascade,
  name text not null, goal text not null default '', expectations text not null default '',
  status text not null default 'planning', starred boolean not null default false,
  starts_on date, ends_on date, landing_url text, github_repo text,
  budget_cents int not null default 0, currency text not null default 'USD',
  platforms jsonb not null default '{}', criteria jsonb not null default '{}', metric_values jsonb not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index campaigns_org on campaigns (org_id, id desc);

create table projects (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  name text not null, status text not null default 'planning', starts_on date, ends_on date, notes text not null default '',
  created_at timestamptz not null default now()
);
create index projects_campaign on projects (campaign_id);

create table campaign_creators (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  creator_id int not null references creators on delete cascade,
  project_id int references projects on delete set null,
  stage text not null default 'shortlisted', pricing_model text not null default 'flat',
  agreed_price_cents int check (agreed_price_cents >= 0), notes text not null default '',
  added_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (campaign_id, creator_id)
);
create index campaign_creators_creator on campaign_creators (creator_id);

create table contracts (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  creator_id int not null references creators on delete cascade,
  title text not null, status text not null default 'draft', amount_cents int not null default 0 check (amount_cents >= 0),
  starts_on date, ends_on date, document_url text, terms_enc text,
  created_at timestamptz not null default now()
);
create index contracts_campaign on contracts (campaign_id);
create index contracts_creator on contracts (creator_id);

create table deliverables (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  creator_id int references creators on delete set null,
  project_id int references projects on delete set null,
  platform text not null, title text not null, status text not null default 'planned',
  due_on date, published_on date, url text, disclosure_ok boolean not null default false,
  created_at timestamptz not null default now()
);
create index deliverables_campaign on deliverables (campaign_id, due_on);
create index deliverables_creator on deliverables (creator_id);

create table payments (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  creator_id int references creators on delete set null,
  amount_cents int not null check (amount_cents > 0), status text not null default 'due' check (status in ('due','paid')),
  due_on date, paid_on date, note text not null default '',
  created_at timestamptz not null default now()
);
create index payments_campaign on payments (campaign_id);

create table metric_entries (
  id int generated always as identity primary key,
  campaign_id int not null references campaigns on delete cascade,
  creator_id int references creators on delete set null,
  deliverable_id int references deliverables on delete cascade,
  platform text not null, metric text not null, value double precision not null check (value >= 0),
  recorded_on date not null default current_date, source text not null default 'manual',
  created_at timestamptz not null default now()
);
create unique index metric_entries_once on metric_entries (campaign_id, coalesce(creator_id,0), coalesce(deliverable_id,0), platform, metric, recorded_on);

create table searches (
  id int generated always as identity primary key,
  org_id int references organizations on delete cascade,
  campaign_id int references campaigns on delete set null,
  mode text not null check (mode in ('keyword','describe')), input text not null, intent text not null default '',
  platforms text[] not null, status text not null default 'running' check (status in ('running','done','cancelled')), enrich_planned boolean not null default false,
  notices jsonb not null default '[]', unresolved int not null default 0,
  created_at timestamptz not null default now(), finished_at timestamptz
);
create index searches_org on searches (org_id, id desc);

create table search_keywords (
  search_id int not null references searches on delete cascade,
  keyword_id int not null references keywords on delete cascade,
  priority int not null check (priority between 0 and 100),
  source text not null check (source in ('user','expanded')),
  primary key (search_id, keyword_id)
);

create table search_tasks (
  id int generated always as identity primary key,
  search_id int not null references searches on delete cascade,
  kind text not null check (kind in ('discover','enrich')), platform text not null,
  payload jsonb not null default '{}', state jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  attempts int not null default 0, run_after timestamptz not null default now(), claimed_at timestamptz, error text
);
create index search_tasks_ready on search_tasks (run_after) where status in ('pending','running');
create index search_tasks_search on search_tasks (search_id, kind, status);

create table search_hits (
  search_id int not null references searches on delete cascade,
  keyword_id int not null references keywords on delete cascade,
  profile_id int not null references creator_profiles on delete cascade,
  url text not null, title text not null default '', published_at timestamptz,
  primary key (search_id, keyword_id, profile_id, url)
);
create index search_hits_profile on search_hits (profile_id);

create table provider_cache (key text primary key, value jsonb not null, expires_at timestamptz not null);

create table email_accounts (
  id int generated always as identity primary key,
  kind text not null check (kind in ('google','microsoft','smtp')),
  address text not null, from_name text not null default '', secret_enc text not null,
  created_at timestamptz not null default now()
);
create unique index email_accounts_address on email_accounts (kind, lower(address));

create table email_templates (
  id int generated always as identity primary key,
  org_id int references organizations on delete cascade,
  name text not null, subject text not null, body text not null, created_at timestamptz not null default now()
);

create table messages (
  id int generated always as identity primary key,
  campaign_id int references campaigns on delete set null,
  creator_id int references creators on delete cascade,
  account_id int references email_accounts on delete set null,
  to_enc text not null, subject text not null, body_enc text not null,
  status text not null default 'draft' check (status in ('draft','sending','sent','failed')), error text,
  created_at timestamptz not null default now(), sent_at timestamptz
);
create index messages_creator on messages (creator_id);
create index messages_campaign on messages (campaign_id);

create table activity (
  id int generated always as identity primary key,
  org_id int references organizations on delete cascade,
  campaign_id int references campaigns on delete cascade,
  creator_id int references creators on delete cascade,
  user_id int references users on delete set null,
  text text not null, created_at timestamptz not null default now()
);
create index activity_org on activity (org_id, id desc);
create index activity_creator on activity (creator_id, id desc);
create index activity_campaign on activity (campaign_id, id desc);
`,
];

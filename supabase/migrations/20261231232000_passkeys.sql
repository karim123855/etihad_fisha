create table if not exists public.passkey_credentials (
  credential_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  webauthn_user_id text not null,
  public_key text not null,
  sign_count bigint not null default 0,
  transports text[] not null default '{}',
  device_type text not null check (device_type in ('singleDevice', 'multiDevice')),
  backed_up boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists passkey_credentials_user_id_idx
  on public.passkey_credentials (user_id);

create table if not exists public.passkey_challenges (
  challenge text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('registration', 'authentication')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check ((purpose = 'registration') = (user_id is not null))
);

create index if not exists passkey_challenges_expires_at_idx
  on public.passkey_challenges (expires_at);

alter table public.passkey_credentials enable row level security;
alter table public.passkey_challenges enable row level security;

revoke all on public.passkey_credentials from public, anon, authenticated;
revoke all on public.passkey_challenges from public, anon, authenticated;
grant all on public.passkey_credentials to service_role;
grant all on public.passkey_challenges to service_role;

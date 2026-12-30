insert into public.notification_settings
  (category, enabled, automatic_enabled, manual_enabled)
values
  ('prayers', true, true, true)
on conflict (category) do nothing;

create table if not exists public.prayer_notification_jobs (
  idempotency_key text primary key,
  cairo_date date not null,
  prayer_key text not null check (prayer_key in ('fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha')),
  notification_type text not null check (notification_type in ('prayer', 'adhkar')),
  preference_tag text not null,
  title text not null,
  message text not null,
  scheduled_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'submitted', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  onesignal_notification_id text,
  last_error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (cairo_date, prayer_key, notification_type)
);

alter table public.prayer_notification_jobs enable row level security;
grant usage on schema public to service_role;
grant select, insert, update on public.prayer_notification_jobs to service_role;

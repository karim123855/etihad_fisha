create table if not exists public.notification_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.notification_admins enable row level security;

create or replace function public.is_notification_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1
      from public.notification_admins
      where user_id = auth.uid()
    )
    or coalesce(auth.jwt()->'app_metadata'->>'role', '') = 'admin';
$$;

grant execute on function public.is_notification_admin() to authenticated;

create table if not exists public.notification_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  category text not null,
  target_type text not null,
  target_url text,
  created_by uuid references auth.users(id),
  status text not null default 'pending',
  onesignal_notification_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error_message text
);

create table if not exists public.notification_settings (
  id uuid primary key default gen_random_uuid(),
  category text unique,
  enabled boolean not null default true,
  automatic_enabled boolean not null default true,
  manual_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

create table if not exists public.notification_event_rules (
  id uuid primary key default gen_random_uuid(),
  event_type text unique,
  category text not null,
  enabled boolean not null default false,
  title_template text not null,
  message_template text not null,
  target_url_template text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

create table if not exists public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  category text not null,
  title text not null,
  message text not null,
  target_url text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  attempts integer not null default 0,
  idempotency_key text not null unique,
  last_error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.notification_campaigns enable row level security;
alter table public.notification_settings enable row level security;
alter table public.notification_event_rules enable row level security;
alter table public.notification_outbox enable row level security;

create policy "notification admins read campaigns"
  on public.notification_campaigns for select
  to authenticated using (public.is_notification_admin());
create policy "notification admins insert campaigns"
  on public.notification_campaigns for insert
  to authenticated with check (public.is_notification_admin());
create policy "notification admins update campaigns"
  on public.notification_campaigns for update
  to authenticated using (public.is_notification_admin());

create policy "notification admins read settings"
  on public.notification_settings for select
  to authenticated using (public.is_notification_admin());
create policy "notification admins manage settings"
  on public.notification_settings for all
  to authenticated using (public.is_notification_admin())
  with check (public.is_notification_admin());

create policy "notification admins read rules"
  on public.notification_event_rules for select
  to authenticated using (public.is_notification_admin());
create policy "notification admins manage rules"
  on public.notification_event_rules for all
  to authenticated using (public.is_notification_admin())
  with check (public.is_notification_admin());

create policy "notification admins read outbox"
  on public.notification_outbox for select
  to authenticated using (public.is_notification_admin());

insert into public.notification_settings (category, enabled, automatic_enabled, manual_enabled)
values
  ('village_news', true, true, true),
  ('announcements', true, true, true),
  ('services', true, true, true),
  ('emergency', true, false, true),
  ('community', true, true, true)
on conflict (category) do nothing;

insert into public.notification_event_rules
  (event_type, category, enabled, title_template, message_template, target_url_template)
values
  ('new_announcement', 'announcements', true, 'إعلان جديد في فيشا بنا', '{{text}}', './'),
  ('new_village_news', 'village_news', false, 'خبر جديد من القرية', '{{text}}', './'),
  ('new_service', 'services', true, 'خدمة جديدة متاحة', '{{name}}', './'),
  ('important_update', 'announcements', true, 'تحديث مهم', '{{text}}', './'),
  ('emergency_alert', 'emergency', false, 'تنبيه طوارئ', '{{text}}', './')
on conflict (event_type) do nothing;

create index if not exists notification_outbox_status_created_idx
  on public.notification_outbox(status, created_at);
create index if not exists notification_campaigns_created_idx
  on public.notification_campaigns(created_at desc);

create or replace function public.queue_notification(
  p_event_type text,
  p_category text,
  p_title text,
  p_message text,
  p_target_url text,
  p_idempotency_key text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.notification_outbox
    (event_type, category, title, message, target_url, idempotency_key)
  values
    (p_event_type, p_category, p_title, p_message, p_target_url, p_idempotency_key)
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.queue_notification(text, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.create_notification_outbox_from_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_category text;
  v_title text;
  v_message text;
  v_url text := './';
  v_enabled boolean;
  v_key text;
begin
  if tg_op = 'UPDATE' and new is not distinct from old then
    return new;
  end if;

  if tg_table_name = 'site_announcements' then
    if coalesce((to_jsonb(new)->>'is_active')::boolean, false) is false then
      return new;
    end if;
    v_event := 'new_announcement';
    v_category := 'announcements';
    v_message := coalesce(to_jsonb(new)->>'text', to_jsonb(new)->>'announcement_text', '');
    v_title := 'إعلان جديد في فيشا بنا';
  elsif tg_table_name = 'workers' then
    v_event := 'new_service';
    v_category := 'services';
    v_title := 'خدمة جديدة متاحة';
    v_message := coalesce(to_jsonb(new)->>'name', '') || ' - ' || coalesce(to_jsonb(new)->>'profession', '');
  elsif tg_table_name = 'pharmacies' then
    v_event := 'new_service';
    v_category := 'services';
    v_title := 'صيدلية جديدة';
    v_message := coalesce(to_jsonb(new)->>'name', 'تم إضافة صيدلية جديدة');
  elsif tg_table_name = 'ambulance_status' then
    v_event := 'important_update';
    v_category := 'announcements';
    v_title := 'تحديث مهم عن حالة الإسعاف';
    v_message := coalesce(to_jsonb(new)->>'note', 'تم تحديث حالة الإسعاف');
  else
    return new;
  end if;

  if tg_op = 'UPDATE' and tg_table_name = 'site_announcements' then
    if coalesce((to_jsonb(old)->>'is_active')::boolean, false)
       and coalesce((to_jsonb(new)->>'is_active')::boolean, false) then
      return new;
    end if;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'ambulance_status'
     and to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then
    return new;
  end if;

  select r.enabled and s.automatic_enabled and s.enabled
    into v_enabled
  from public.notification_event_rules r
  join public.notification_settings s on s.category = r.category
  where r.event_type = v_event;

  if coalesce(v_enabled, false) is false then
    return new;
  end if;

  v_key := v_event || ':' || tg_table_name || ':' || coalesce(to_jsonb(new)->>'id', '');
  perform public.queue_notification(
    v_event, v_category, v_title, v_message, v_url, v_key
  );
  return new;
exception
  when others then
    raise warning 'notification trigger failed: %', sqlerrm;
    return new;
end;
$$;

revoke all on function public.create_notification_outbox_from_change() from public, anon, authenticated;

drop trigger if exists notification_site_announcements_trigger on public.site_announcements;
create trigger notification_site_announcements_trigger
after insert or update on public.site_announcements
for each row execute function public.create_notification_outbox_from_change();

drop trigger if exists notification_workers_trigger on public.workers;
create trigger notification_workers_trigger
after insert on public.workers
for each row execute function public.create_notification_outbox_from_change();

drop trigger if exists notification_pharmacies_trigger on public.pharmacies;
create trigger notification_pharmacies_trigger
after insert on public.pharmacies
for each row execute function public.create_notification_outbox_from_change();

drop trigger if exists notification_ambulance_trigger on public.ambulance_status;
create trigger notification_ambulance_trigger
after update on public.ambulance_status
for each row execute function public.create_notification_outbox_from_change();

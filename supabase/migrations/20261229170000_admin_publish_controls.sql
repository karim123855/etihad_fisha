alter table public.fares
  add column if not exists is_published boolean not null default true;
alter table public.site_announcements
  add column if not exists is_published boolean not null default true;
alter table public.ambulance_status
  add column if not exists is_published boolean not null default true;
alter table public.blood_donors
  add column if not exists is_published boolean not null default true;
alter table public.pharmacies
  add column if not exists is_published boolean not null default true;
alter table public.workers
  add column if not exists is_published boolean not null default true;

grant execute on function public.is_notification_admin() to anon, authenticated;

alter table public.fares enable row level security;
drop policy if exists "public read published fares" on public.fares;
drop policy if exists "restrict unpublished fares" on public.fares;
create policy "public read published fares"
  on public.fares for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished fares"
  on public.fares as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());
drop policy if exists "admins manage fares" on public.fares;
create policy "admins manage fares"
  on public.fares for all to authenticated
  using (public.is_notification_admin())
  with check (public.is_notification_admin());

alter table public.site_announcements enable row level security;
drop policy if exists "public read published announcements" on public.site_announcements;
drop policy if exists "restrict unpublished announcements" on public.site_announcements;
create policy "public read published announcements"
  on public.site_announcements for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished announcements"
  on public.site_announcements as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());
drop policy if exists "admins manage announcements" on public.site_announcements;
create policy "admins manage announcements"
  on public.site_announcements for all to authenticated
  using (public.is_notification_admin())
  with check (public.is_notification_admin());

alter table public.ambulance_status enable row level security;
drop policy if exists "public read published ambulance status" on public.ambulance_status;
drop policy if exists "restrict unpublished ambulance status" on public.ambulance_status;
create policy "public read published ambulance status"
  on public.ambulance_status for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished ambulance status"
  on public.ambulance_status as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());
drop policy if exists "admins manage ambulance status" on public.ambulance_status;
create policy "admins manage ambulance status"
  on public.ambulance_status for all to authenticated
  using (public.is_notification_admin())
  with check (public.is_notification_admin());

-- Keep the existing blood-donor RLS state and write policies unchanged for public registration.
drop policy if exists "public read published donors" on public.blood_donors;
drop policy if exists "restrict unpublished donors" on public.blood_donors;
create policy "public read published donors"
  on public.blood_donors for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished donors"
  on public.blood_donors as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());

alter table public.pharmacies enable row level security;
drop policy if exists "public read published pharmacies" on public.pharmacies;
drop policy if exists "restrict unpublished pharmacies" on public.pharmacies;
create policy "public read published pharmacies"
  on public.pharmacies for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished pharmacies"
  on public.pharmacies as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());
drop policy if exists "admins manage pharmacies" on public.pharmacies;
create policy "admins manage pharmacies"
  on public.pharmacies for all to authenticated
  using (public.is_notification_admin())
  with check (public.is_notification_admin());

alter table public.workers enable row level security;
drop policy if exists "public read published workers" on public.workers;
drop policy if exists "restrict unpublished workers" on public.workers;
create policy "public read published workers"
  on public.workers for select to anon, authenticated
  using (is_published or public.is_notification_admin());
create policy "restrict unpublished workers"
  on public.workers as restrictive for select to anon, authenticated
  using (is_published or public.is_notification_admin());
drop policy if exists "admins manage workers" on public.workers;
create policy "admins manage workers"
  on public.workers for all to authenticated
  using (public.is_notification_admin())
  with check (public.is_notification_admin());

update public.notification_event_rules
set enabled = false, updated_at = now()
where event_type in ('new_announcement', 'new_service', 'important_update');

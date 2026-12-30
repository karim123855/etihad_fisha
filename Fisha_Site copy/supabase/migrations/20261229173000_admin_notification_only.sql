drop policy if exists "public read published fares" on public.fares;
drop policy if exists "restrict unpublished fares" on public.fares;
drop policy if exists "public read all fares" on public.fares;
create policy "public read all fares"
  on public.fares for select to anon, authenticated
  using (true);

drop policy if exists "public read published announcements" on public.site_announcements;
drop policy if exists "restrict unpublished announcements" on public.site_announcements;
drop policy if exists "public read all announcements" on public.site_announcements;
create policy "public read all announcements"
  on public.site_announcements for select to anon, authenticated
  using (true);

drop policy if exists "public read published ambulance status" on public.ambulance_status;
drop policy if exists "restrict unpublished ambulance status" on public.ambulance_status;
drop policy if exists "public read all ambulance status" on public.ambulance_status;
create policy "public read all ambulance status"
  on public.ambulance_status for select to anon, authenticated
  using (true);

drop policy if exists "public read published donors" on public.blood_donors;
drop policy if exists "restrict unpublished donors" on public.blood_donors;
drop policy if exists "public read all donors" on public.blood_donors;
create policy "public read all donors"
  on public.blood_donors for select to anon, authenticated
  using (true);

drop policy if exists "public read published pharmacies" on public.pharmacies;
drop policy if exists "restrict unpublished pharmacies" on public.pharmacies;
drop policy if exists "public read all pharmacies" on public.pharmacies;
create policy "public read all pharmacies"
  on public.pharmacies for select to anon, authenticated
  using (true);

drop policy if exists "public read published workers" on public.workers;
drop policy if exists "restrict unpublished workers" on public.workers;
drop policy if exists "public read all workers" on public.workers;
create policy "public read all workers"
  on public.workers for select to anon, authenticated
  using (true);

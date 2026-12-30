grant usage on schema public to service_role;
grant select on table public.notification_admins to service_role;
grant select on table public.notification_settings to service_role;
grant select, insert, update on table public.notification_campaigns to service_role;

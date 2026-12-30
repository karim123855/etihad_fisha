DO $rollback$
BEGIN
  IF to_regclass('public.bookings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS bookings_enforce_doctor_schedule ON public.bookings;
  END IF;
END;
$rollback$;

DROP FUNCTION IF EXISTS public.check_doctor_booking_availability(text, date, time);
DROP FUNCTION IF EXISTS public.enforce_doctor_booking_schedule();
DROP FUNCTION IF EXISTS public.validate_doctor_booking_schedule(text, date, time, text);

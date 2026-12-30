CREATE OR REPLACE FUNCTION public.validate_doctor_booking_schedule(
  p_doctor_id text,
  p_booking_date date,
  p_slot_time time,
  p_booking_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  doctor_data jsonb;
  configured_days text[];
  configured_slots text[];
  raw_days jsonb;
  raw_slots jsonb;
  booking_day integer;
  is_working_day boolean;
  recurrence text;
  anchor_text text;
  anchor_date_value date;
  week_offset integer;
  paired_date date;
BEGIN
  IF p_doctor_id IS NULL OR p_booking_date IS NULL OR p_slot_time IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'A doctor, booking date, and appointment time are required.';
  END IF;

  SELECT to_jsonb(doctor)
  INTO doctor_data
  FROM public.doctors AS doctor
  WHERE doctor.id::text = p_doctor_id;

  IF doctor_data IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23503',
      MESSAGE = 'The selected doctor does not exist.';
  END IF;

  IF p_booking_date < CURRENT_DATE THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'The booking date cannot be in the past.';
  END IF;

  booking_day := EXTRACT(DOW FROM p_booking_date)::integer;
  raw_days := doctor_data -> 'working_days';

  IF jsonb_typeof(raw_days) = 'array' THEN
    SELECT array_agg(day_value)
    INTO configured_days
    FROM jsonb_array_elements_text(raw_days) AS days(day_value);
  ELSIF jsonb_typeof(raw_days) = 'string' THEN
    configured_days := string_to_array(raw_days #>> '{}', ',');
  END IF;

  IF cardinality(configured_days) > 0 THEN
    SELECT EXISTS (
      SELECT 1
      FROM unnest(configured_days) AS configured(day_value)
      WHERE CASE lower(btrim(configured.day_value))
        WHEN '0' THEN 0
        WHEN 'sun' THEN 0
        WHEN 'sunday' THEN 0
        WHEN 'الأحد' THEN 0
        WHEN 'الاحد' THEN 0
        WHEN '1' THEN 1
        WHEN 'mon' THEN 1
        WHEN 'monday' THEN 1
        WHEN 'الإثنين' THEN 1
        WHEN 'الاثنين' THEN 1
        WHEN '2' THEN 2
        WHEN 'tue' THEN 2
        WHEN 'tuesday' THEN 2
        WHEN 'الثلاثاء' THEN 2
        WHEN '3' THEN 3
        WHEN 'wed' THEN 3
        WHEN 'wednesday' THEN 3
        WHEN 'الأربعاء' THEN 3
        WHEN 'الاربعاء' THEN 3
        WHEN '4' THEN 4
        WHEN 'thu' THEN 4
        WHEN 'thursday' THEN 4
        WHEN 'الخميس' THEN 4
        WHEN '5' THEN 5
        WHEN 'fri' THEN 5
        WHEN 'friday' THEN 5
        WHEN 'الجمعة' THEN 5
        WHEN '6' THEN 6
        WHEN 'sat' THEN 6
        WHEN 'saturday' THEN 6
        WHEN 'السبت' THEN 6
        ELSE NULL
      END = booking_day
    )
    INTO is_working_day;

    IF NOT is_working_day THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'The selected date is outside the doctor''s working days.';
    END IF;
  END IF;

  recurrence := lower(btrim(coalesce(doctor_data ->> 'recurrence_rule', '')));
  IF recurrence = 'biweekly' THEN
    anchor_text := coalesce(
      nullif(left(doctor_data ->> 'anchor_date', 10), ''),
      nullif(left(doctor_data ->> 'start_date', 10), '')
    );

    IF anchor_text IS NOT NULL THEN
      anchor_date_value := anchor_text::date;
      week_offset := floor((p_booking_date - anchor_date_value)::numeric / 7)::integer;
      IF mod(abs(week_offset), 2) <> 0 THEN
        RAISE EXCEPTION USING
          ERRCODE = '23514',
          MESSAGE = 'The selected date is outside the doctor''s scheduled biweekly week.';
      END IF;
    END IF;
  ELSIF recurrence = 'either_sat_sun' THEN
    IF booking_day NOT IN (0, 6) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'This doctor is scheduled for either Saturday or Sunday.';
    END IF;

    paired_date := p_booking_date + CASE WHEN booking_day = 6 THEN 1 ELSE -1 END;
    IF EXISTS (
      SELECT 1
      FROM public.bookings AS booking
      WHERE booking.doctor_id::text = p_doctor_id
        AND booking.booking_date::date = paired_date
        AND booking.status IN ('pending', 'confirmed')
        AND booking.id::text <> coalesce(p_booking_id, '')
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'The doctor already has a booking on the other weekend day.';
    END IF;
  END IF;

  raw_slots := doctor_data -> 'slots';
  IF jsonb_typeof(raw_slots) = 'array' THEN
    SELECT array_agg(slot_value)
    INTO configured_slots
    FROM jsonb_array_elements_text(raw_slots) AS slots(slot_value);
  ELSIF jsonb_typeof(raw_slots) = 'string' THEN
    configured_slots := string_to_array(raw_slots #>> '{}', ',');
  END IF;

  IF cardinality(configured_slots) IS NULL OR cardinality(configured_slots) = 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'No appointment times are configured for this doctor.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM unnest(configured_slots) AS configured(slot_value)
    WHERE (
      btrim(configured.slot_value) ~ '^[0-9]{1,2}:[0-9]{2}(:[0-9]{2})?$'
      AND btrim(configured.slot_value)::time = p_slot_time
    ) OR (
      btrim(configured.slot_value) ~ '^([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)[[:space:]]*[-–][[:space:]]*([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)$'
      AND p_slot_time >= (regexp_match(
        btrim(configured.slot_value),
        '^([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)[[:space:]]*[-–][[:space:]]*([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)$'
      ))[1]::time
      AND p_slot_time < (regexp_match(
        btrim(configured.slot_value),
        '^([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)[[:space:]]*[-–][[:space:]]*([0-9]{1,2}:[0-9]{2}(:[0-9]{2})?)$'
      ))[3]::time
    )
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'The selected time is outside the doctor''s configured appointment times.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      p_doctor_id || '|' || p_booking_date::text || '|' || p_slot_time::text,
      0
    )
  );

  IF EXISTS (
    SELECT 1
    FROM public.bookings AS booking
    WHERE booking.doctor_id::text = p_doctor_id
      AND booking.booking_date::date = p_booking_date
      AND booking.slot_time::time = p_slot_time
      AND booking.status IN ('pending', 'confirmed')
      AND booking.id::text <> coalesce(p_booking_id, '')
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23505',
      MESSAGE = 'This doctor appointment has already been booked.';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_doctor_booking_availability(
  p_doctor_id text,
  p_booking_date date,
  p_slot_time time
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  PERFORM public.validate_doctor_booking_schedule(
    p_doctor_id,
    p_booking_date,
    p_slot_time
  );
  RETURN jsonb_build_object('available', true);
EXCEPTION
  WHEN check_violation OR foreign_key_violation OR unique_violation THEN
    RETURN jsonb_build_object('available', false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_doctor_booking_schedule()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  PERFORM public.validate_doctor_booking_schedule(
    NEW.doctor_id::text,
    NEW.booking_date::date,
    NEW.slot_time::time,
    NEW.id::text
  );
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_doctor_booking_schedule(text, date, time, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_doctor_booking_availability(text, date, time) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_doctor_booking_availability(text, date, time) TO anon, authenticated;

DROP TRIGGER IF EXISTS bookings_enforce_doctor_schedule ON public.bookings;

CREATE TRIGGER bookings_enforce_doctor_schedule
BEFORE INSERT OR UPDATE OF doctor_id, booking_date, slot_time
ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.enforce_doctor_booking_schedule();

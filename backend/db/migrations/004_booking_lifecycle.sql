-- Actual use is stored beside the original schedule. start_hour and end_hour stay as booked.

ALTER TABLE occupancy_settings
  ADD COLUMN IF NOT EXISTS early_finish_vacancy_minutes integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS early_finish_alerts_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_no_show_release_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE room_bookings
  ADD COLUMN IF NOT EXISTS actual_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS actual_finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS finish_reason varchar(40),
  ADD COLUMN IF NOT EXISTS finish_note text,
  ADD COLUMN IF NOT EXISTS finish_difference_minutes integer,
  ADD COLUMN IF NOT EXISTS actual_duration_minutes integer,
  ADD COLUMN IF NOT EXISTS occupancy_lifecycle varchar(40) NOT NULL DEFAULT 'SCHEDULED',
  ADD COLUMN IF NOT EXISTS vacant_since timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_vacant_minutes integer;

ALTER TABLE room_bookings DROP CONSTRAINT IF EXISTS room_bookings_finish_reason_chk;
ALTER TABLE room_bookings
  ADD CONSTRAINT room_bookings_finish_reason_chk CHECK (
    finish_reason IS NULL OR finish_reason IN (
      'ADMIN_MANUAL_FINISH',
      'AUTO_RELEASE_NO_SHOW',
      'ADMIN_CONFIRMED_EARLY_FINISH',
      'NORMAL_COMPLETION',
      'ADMIN_MANUAL_CANCELLATION'
    )
  );

ALTER TABLE room_bookings DROP CONSTRAINT IF EXISTS room_bookings_lifecycle_chk;
ALTER TABLE room_bookings
  ADD CONSTRAINT room_bookings_lifecycle_chk CHECK (
    occupancy_lifecycle IN (
      'SCHEDULED',
      'ACTIVE',
      'POSSIBLY_FINISHED_EARLY',
      'POSSIBLE_NO_SHOW',
      'FINISHED_EARLY',
      'COMPLETED',
      'AUTO_RELEASED',
      'CANCELED'
    )
  );

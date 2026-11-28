-- Occupancy monitoring is independent of bookings.
-- room_presence_current already stores the latest presence for a room.
-- These statements extend that table and add device, history, and alert records.

DELETE FROM room_presence_current WHERE room_id IS NULL;

ALTER TABLE room_presence_current
  ALTER COLUMN room_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'room_presence_current_pkey'
  ) THEN
    ALTER TABLE room_presence_current
      ADD CONSTRAINT room_presence_current_pkey PRIMARY KEY (room_id);
  END IF;
END $$;

ALTER TABLE room_presence_current
  ADD COLUMN IF NOT EXISTS device_id uuid,
  ADD COLUMN IF NOT EXISTS last_person_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_vacant_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_observed_at timestamptz,
  ADD COLUMN IF NOT EXISTS device_status varchar(20) NOT NULL DEFAULT 'OFFLINE',
  ADD COLUMN IF NOT EXISTS booking_context varchar(40),
  ADD COLUMN IF NOT EXISTS booking_id uuid,
  ADD COLUMN IF NOT EXISTS classification varchar(40),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS room_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  room_id uuid NOT NULL REFERENCES rooms(id),
  name varchar(120) NOT NULL,
  device_type varchar(40) NOT NULL DEFAULT 'XIAO_ESP32S3_SENSE',
  token_hash varchar(64) NOT NULL UNIQUE,
  token_prefix varchar(12) NOT NULL,
  connection_status varchar(20) NOT NULL DEFAULT 'OFFLINE',
  last_heartbeat timestamptz,
  simulator_enabled boolean NOT NULL DEFAULT false,
  state integer NOT NULL DEFAULT 1
);

CREATE UNIQUE INDEX IF NOT EXISTS room_devices_one_active_room
  ON room_devices (room_id)
  WHERE state = 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'room_presence_current_device_id_fkey'
  ) THEN
    ALTER TABLE room_presence_current
      ADD CONSTRAINT room_presence_current_device_id_fkey
      FOREIGN KEY (device_id) REFERENCES room_devices(id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'room_presence_current_booking_id_fkey'
  ) THEN
    ALTER TABLE room_presence_current
      ADD CONSTRAINT room_presence_current_booking_id_fkey
      FOREIGN KEY (booking_id) REFERENCES room_bookings(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS room_occupancy_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  room_id uuid NOT NULL REFERENCES rooms(id),
  device_id uuid NOT NULL REFERENCES room_devices(id),
  occupancy_status varchar(20) NOT NULL,
  event_type varchar(40) NOT NULL,
  observation_kind varchar(20) NOT NULL,
  confidence numeric(5, 4),
  detected_at timestamptz NOT NULL,
  booking_id uuid REFERENCES room_bookings(id) ON DELETE SET NULL,
  booking_context varchar(40) NOT NULL,
  classification varchar(40) NOT NULL,
  source varchar(20) NOT NULL,
  inference_mode varchar(40) NOT NULL,
  CONSTRAINT room_occupancy_events_type_chk CHECK (
    event_type IN ('PERSON_DETECTED', 'NO_PERSON_DETECTED')
  ),
  CONSTRAINT room_occupancy_events_status_chk CHECK (
    occupancy_status IN ('OCCUPIED', 'VACANT')
  ),
  CONSTRAINT room_occupancy_events_source_chk CHECK (
    source IN ('REAL_DEVICE', 'SIMULATOR')
  ),
  CONSTRAINT room_occupancy_events_inference_chk CHECK (
    inference_mode IN ('REAL_INFERENCE', 'SYNTHETIC_SIGNAL')
  ),
  CONSTRAINT room_occupancy_events_simulator_claim_chk CHECK (
    source <> 'SIMULATOR' OR inference_mode = 'SYNTHETIC_SIGNAL'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS room_occupancy_events_dedupe
  ON room_occupancy_events (device_id, detected_at, event_type);

CREATE INDEX IF NOT EXISTS room_occupancy_events_room_time
  ON room_occupancy_events (room_id, detected_at DESC);

CREATE TABLE IF NOT EXISTS room_occupancy_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  room_id uuid NOT NULL REFERENCES rooms(id),
  device_id uuid REFERENCES room_devices(id),
  booking_id uuid REFERENCES room_bookings(id) ON DELETE SET NULL,
  alert_type varchar(40) NOT NULL,
  description text NOT NULL,
  alert_at timestamptz NOT NULL,
  resolution_status varchar(20) NOT NULL DEFAULT 'OPEN',
  resolved_at timestamptz,
  CONSTRAINT room_occupancy_alerts_type_chk CHECK (
    alert_type IN (
      'POSSIBLE_NO_SHOW',
      'OCCUPIED_WITHOUT_BOOKING',
      'POSSIBLE_OVERSTAY',
      'DEVICE_OFFLINE'
    )
  ),
  CONSTRAINT room_occupancy_alerts_resolution_chk CHECK (
    resolution_status IN ('OPEN', 'RESOLVED')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS room_occupancy_alerts_open_booking
  ON room_occupancy_alerts (room_id, alert_type, booking_id)
  WHERE resolution_status = 'OPEN' AND booking_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS room_occupancy_alerts_open_room
  ON room_occupancy_alerts (room_id, alert_type)
  WHERE resolution_status = 'OPEN' AND booking_id IS NULL;

CREATE INDEX IF NOT EXISTS room_occupancy_alerts_open_time
  ON room_occupancy_alerts (resolution_status, alert_at DESC);

CREATE TABLE IF NOT EXISTS occupancy_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  periodic_interval_seconds integer NOT NULL DEFAULT 300,
  heartbeat_timeout_seconds integer NOT NULL DEFAULT 90,
  no_show_grace_minutes integer NOT NULL DEFAULT 15,
  overstay_grace_minutes integer NOT NULL DEFAULT 10,
  early_arrival_minutes integer NOT NULL DEFAULT 30,
  retention_days integer NOT NULL DEFAULT 365
);

INSERT INTO occupancy_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

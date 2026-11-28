-- Real detections from the MacBook camera.
-- Images are not stored. These columns keep model metadata and camera settings.

ALTER TABLE room_devices
  ADD COLUMN IF NOT EXISTS monitoring_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS camera_index integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS confidence_threshold numeric(4, 3) NOT NULL DEFAULT 0.500,
  ADD COLUMN IF NOT EXISTS detection_interval_seconds integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS absence_grace_seconds integer NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS observation_interval_seconds integer,
  ADD COLUMN IF NOT EXISTS model_name varchar(40),
  ADD COLUMN IF NOT EXISTS last_fps numeric(6, 1);

ALTER TABLE room_presence_current
  ADD COLUMN IF NOT EXISTS last_confidence numeric(5, 4);

ALTER TABLE room_occupancy_events
  ADD COLUMN IF NOT EXISTS model_name varchar(40);

ALTER TABLE room_occupancy_events DROP CONSTRAINT IF EXISTS room_occupancy_events_type_chk;
ALTER TABLE room_occupancy_events ADD CONSTRAINT room_occupancy_events_type_chk CHECK (
  event_type IN ('PERSON_DETECTED', 'NO_PERSON_DETECTED', 'PERSON_LEFT')
);

ALTER TABLE room_occupancy_events DROP CONSTRAINT IF EXISTS room_occupancy_events_source_chk;
ALTER TABLE room_occupancy_events ADD CONSTRAINT room_occupancy_events_source_chk CHECK (
  source IN ('REAL_DEVICE', 'SIMULATOR', 'MACBOOK_CAMERA')
);

ALTER TABLE room_occupancy_events DROP CONSTRAINT IF EXISTS room_occupancy_events_inference_chk;
ALTER TABLE room_occupancy_events ADD CONSTRAINT room_occupancy_events_inference_chk CHECK (
  inference_mode IN ('REAL_INFERENCE', 'SYNTHETIC_SIGNAL', 'REAL_AI')
);

ALTER TABLE room_occupancy_events DROP CONSTRAINT IF EXISTS room_occupancy_events_simulator_claim_chk;
ALTER TABLE room_occupancy_events ADD CONSTRAINT room_occupancy_events_simulator_claim_chk CHECK (
  (source <> 'SIMULATOR' OR inference_mode = 'SYNTHETIC_SIGNAL')
  AND (source <> 'MACBOOK_CAMERA' OR inference_mode = 'REAL_AI')
);

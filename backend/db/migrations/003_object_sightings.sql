-- Object labels from the local camera. No images are stored.

CREATE TABLE IF NOT EXISTS room_object_sightings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  room_id uuid NOT NULL REFERENCES rooms(id),
  device_id uuid NOT NULL REFERENCES room_devices(id),
  label varchar(40) NOT NULL,
  category varchar(20) NOT NULL,
  confidence numeric(5, 4) NOT NULL,
  sighting_type varchar(20) NOT NULL,
  person_present boolean NOT NULL,
  detected_at timestamptz NOT NULL,
  model_name varchar(40),
  CONSTRAINT room_object_sightings_category_chk CHECK (category IN ('ITEM', 'FIXTURE')),
  CONSTRAINT room_object_sightings_type_chk CHECK (
    sighting_type IN ('SEEN', 'STILL_PRESENT', 'GONE')
  ),
  CONSTRAINT room_object_sightings_confidence_chk CHECK (
    confidence >= 0 AND confidence <= 1
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS room_object_sightings_dedupe
  ON room_object_sightings (device_id, label, detected_at, sighting_type);

CREATE INDEX IF NOT EXISTS room_object_sightings_room_time
  ON room_object_sightings (room_id, detected_at DESC);

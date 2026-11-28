-- Required row and starter rooms. Safe to run more than once.

INSERT INTO occupancy_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO rooms (
  building, room_number, room_type, booking_type, capacity, description, booking_approval, state
)
SELECT *
FROM (
  VALUES
    ('Main Building', 'A-12', 'SEMINAR'::room_types, 'FULLY'::booking_types, 24, 'Seminar room on the first floor.', 'NOT_REQUIRED'::booking_approval_types, 1),
    ('Main Building', 'A-20', 'MEETING_ROOM'::room_types, 'FULLY'::booking_types, 8, 'Small meeting room.', 'NOT_REQUIRED'::booking_approval_types, 1),
    ('Central Library', 'CL-002', 'CONFERENCE_ROOM'::room_types, 'FULLY'::booking_types, 16, 'Group study room in the library.', 'REQUIRED'::booking_approval_types, 1),
    ('Science Building', 'S-101', 'COMPUTER_LAB'::room_types, 'PARTIAL'::booking_types, 30, 'Shared computer lab. Several groups can book seats at the same time.', 'NOT_REQUIRED'::booking_approval_types, 1)
) AS starter (
  building, room_number, room_type, booking_type, capacity, description, booking_approval, state
)
WHERE NOT EXISTS (SELECT 1 FROM rooms);

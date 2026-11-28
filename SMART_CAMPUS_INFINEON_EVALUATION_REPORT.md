# Smart Campus Room Assistant — Infineon Challenge 01 Evaluation

Audit date: 28 November 2026  
Scope: existing repository only. No source, configuration, database, or runtime state was changed for this review.  
Method: source tracing, unit-test inspection, and read-only observation of the already running local API log.

This report scores what is implemented and what could be confirmed. It does not score intended behavior that the code does not perform.

---

## 1. Executive Summary

Smart Campus Room Assistant is a working university room-booking application with a second layer that compares reservations to detected presence. Students and staff can search for a room, see whether it is free, reserved, occupied, or in an exception state, and request a booking. Administrators can manage rooms, approvals, occupancy rules, alerts, and history.

The XIAO ESP32-S3 Sense path that is actually wired up is a **camera uploader running in the Velxio simulator**. The sketch captures a JPEG, sends it to the backend, and then turns a single LED on or blinks it from the server’s answer. **Person detection does not run on the board.** A YOLO model (`yolo26n.pt`) runs in a Python process on the computer that hosts the API. Booking comparison, ghost-booking and no-show logic, overstay, early departure, and the 10-minute occupancy heatmap all run on the backend.

During this audit the local API was already receiving those camera uploads. Log lines show frames for rooms such as “Central Library - CL-002” and “Main Building - A-12”, with `PERSON_DETECTED` stored as `OCCUPIED` at about 91% confidence. That confirms the simulator-to-backend-to-database path for a person entering a room. It does not confirm a physical board, a physical LED, microphone use, or sound output. None of those last three are implemented.

Estimated score: **21 / 30**.

| Criterion | Score |
|---|---:|
| Creativity of the solution | 8 / 10 |
| Quality of the user interaction | 8 / 10 |
| Use of the board | 5 / 10 |

The strongest criterion is creativity of the campus-operations idea. The weakest is on-board logic: the board captures and signals, and the server decides what the room situation means.

---

## 2. Project Overview

The repository is a local full-stack system plus two sensing clients.

| Part | Role | Where it runs |
|---|---|---|
| `frontend/` | Vue 3 application (PrimeVue). Find a room, bookings, timetable, room pages, occupancy, item search. | Browser |
| `backend/` | NestJS API, PostgreSQL via `pg-promise`. Bookings, permissions, occupancy classification, alerts. | Server process (`./dev.sh`, API on port 7001) |
| PostgreSQL `room_booking_ai` | Rooms, users, bookings, devices, presence, events, alerts, object sightings. | Database |
| `firmware/xiao-esp32s3-sense/occupancy_monitor.ino` | Velxio / XIAO sketch. Wi-Fi, camera capture, HTTP upload, LED. | Velxio simulator in the observed run. Physical hardware was not present for this audit. |
| `ai-occupancy/` | YOLO inference (`detector.py`, `infer_frame.py`) and a separate MacBook-camera agent (`monitor.py`). | Host computer, not the ESP32 |

Target users are encoded in the account model: `ADMIN`, `STAFF`, `STUDENT`, and `GUEST`, with permission flags such as `BOOKING_CREATE`, `BOOKING_APPROVE`, `OCCUPANCY_VIEW`, and `OCCUPANCY_MANAGE`.

The root `README.md` is only the title “Room-Booking”. The problem and the product behavior are defined in the application copy and in the domain code, not in a written problem statement.

There are three occupancy inputs. They must not be described as one device feature.

1. **Velxio camera upload** (`POST /api/occupancy/v1/velxio/camera`). The sketch sends a JPEG. The API runs YOLO on the host and stores a real-inference event (`inferenceMode: REAL_AI`). This is the path the current sketch uses.
2. **Velxio synthetic event** (`POST /api/occupancy/v1/velxio/events`). A JSON presence flag is stored as `source: SIMULATOR` and `inferenceMode: SYNTHETIC_SIGNAL`. The current sketch does not call this route. Integration tests do.
3. **MacBook camera** (`ai-occupancy/monitor.py` to `POST /api/occupancy/v1/devices/events`). A laptop webcam and the same YOLO stack. This is a second, non-board client. The occupancy page still leads with instructions for it.

An in-app simulator (`OccupancyService.simulate`) can also inject synthetic present/absent signals. No occupancy screen in the current frontend calls that endpoint.

---

## 3. Problem and Proposed Solution

The implementation addresses a shared-campus room problem, not only a reservation calendar.

| Problem | What the code does |
|---|---|
| Hard to find a usable room | “Find a room” filters by time, people, building, floor, type, and approval, then explains each match in plain language (`FindView.vue`, `explainRecommendation`). |
| Booked but unused (ghost booking / no-show) | A vacant room during a booking becomes `BOOKED_BUT_VACANT`, then `POSSIBLE_NO_SHOW` after a grace period if nobody was seen (`classifyPresence`, `assessBooking`). |
| No real-time occupancy | Current presence is stored per room and shown as occupied, vacant, unknown, or camera offline. Offline is never treated as empty. |
| Occupied with no booking | `OCCUPIED_WITHOUT_BOOKING` plus an alert. |
| Staying past the reservation | `OCCUPIED_AFTER_BOOKING` and, after the overstay grace, `POSSIBLE_OVERSTAY`. |
| Left early | After a person was seen and the room stays empty past a vacancy threshold, the booking is `POSSIBLY_FINISHED_EARLY`. An administrator must confirm. It is not auto-cancelled. |
| When was someone last seen | `lastPersonAt` on occupancy cards, booking lists, and the booking visit summary. |
| What happened across the booking | Booking detail draws a heatmap with **10-minute** buckets (`buildHeatmap`). |

Availability search, approvals, whole-room versus shared-seat bookings, and an item-sighting list sit around that core. The item finder records COCO object labels. It does not identify people or owners.

---

## 4. System Architecture

```mermaid
flowchart LR
  subgraph device [Velxio XIAO ESP32-S3 Sense sketch]
    CAM[Camera JPEG]
    WIFI[Wi-Fi HTTP client]
    LED[GPIO 21 LED]
  end

  subgraph host [API host computer]
    API[NestJS occupancy API]
    YOLO[Python YOLO yolo26n]
    DB[(PostgreSQL)]
  end

  subgraph ui [Browser]
    FIND[Find and book]
    ROOM[Room page and live frame]
    OCC[Occupancy and history]
  end

  CAM --> WIFI
  WIFI -->|multipart frame plus room id| API
  API -->|image path| YOLO
  YOLO -->|person and object labels| API
  API --> DB
  API -->|person, confidence, event type| LED
  DB --> API
  API --> FIND
  API --> ROOM
  API --> OCC
```

**Frontend.** Renders rooms, bookings, situations, alerts, timelines, and the latest marked frame. It does not decide whether a person is present or whether a booking is a no-show. Those labels come from the API.

**Backend.** Authenticates users and the device token, stores bookings, runs YOLO for uploaded frames, turns person/absence into occupancy events, compares those events with the booking schedule, raises alerts, and builds timelines and the 10-minute heatmap.

**Database.** Holds users, rooms, bookings, `room_devices`, `room_presence_current`, `room_occupancy_events`, `room_occupancy_alerts`, object sightings, and occupancy settings.

**Device / simulator.** Loads the room list, captures a frame about every 10 seconds, uploads it for one room, advances to the next room after a successful upload, and drives the LED from the JSON response.

### Traced path: simulator frame to the room page

This path matches both the sketch and the API log observed on 28 November 2026.

1. `setup()` in `occupancy_monitor.ino` connects Wi-Fi, starts the camera, and `GET`s `/api/occupancy/v1/velxio/rooms` with `X-Device-Token`.
2. Every 10 seconds `captureAndUpload()` takes a JPEG with `esp_camera_fb_get()` and `uploadPhoto()` posts it as multipart field `frame`, with `roomId` and a note `Velxio camera - {building} - {roomNumber}`.
3. `OccupancyController.velxioCamera` calls `OccupancyService.inspectVelxioCamera`. The image is saved under `backend/uploads/velxio-camera/`.
4. `VelxioVision.detect` starts `ai-occupancy/.venv` Python on `infer_frame.py`. `PersonDetector` runs Ultralytics YOLO on the host and returns labels plus a marked JPEG.
5. `FrameOccupancy.update` on the server decides `PERSON_DETECTED` or `PERSON_LEFT`. One missed person does not immediately mark the room vacant. Absence waits for `absenceGraceSeconds`.
6. `applyEvent` calls `classifyPresence`, which joins that fact to bookings, then `insertEvent` / `upsertCurrent` write the row. `reportCamera` refreshes the device heartbeat.
7. The response JSON includes `person`, `confidence`, and `eventType`. The sketch prints them and calls `setLED` or `blinkLED`.
8. A user who can view occupancy opens the room page. `RoomDetailView` polls `GET /api/occupancy/v1/rooms/:id/live` every 4 seconds and loads `GET .../frame`. The occupancy list polls room cards that include `displayStatus` and `lastPersonAt`.

Observed log evidence, not a new test run for this audit:

- `POST /api/occupancy/v1/velxio/camera` from `127.0.0.1`
- note text identical to the sketch: `Velxio camera - Central Library - CL-002` and `Velxio camera - Main Building - A-12`
- `PERSON_DETECTED confidence=0.9111 stored=true status=OCCUPIED` and a second detection at `0.9101`
- segmented JPEGs written beside the saved frames
- the browser then calling `GET .../live`, `GET /api/occupancy/v1/rooms`, and `GET /api/occupancy/v1/dashboard` with HTTP 200

The sketch’s configured base URL is an ngrok host. The API saw `127.0.0.1`, which is consistent with a tunnel terminating on this machine. This audit did not inspect the Velxio web UI or a serial monitor, so the LED reaction was not seen. The request note is specific enough to attribute the uploads to this sketch rather than to `monitor.py`.

Important demo limitation: one camera walks the room list. The same style of frame was applied to CL-002 and then A-12 about ten seconds apart. That is a simulator demonstration of many rooms, not one sensor installed in each room.

---

## 5. Implemented Features and Verification

| Feature | Where it executes | Evidence | Status |
|---|---|---|---|
| Account login, roles, permissions | Backend auth, Vue router guards | `auth.service`, `router.ts`, `AppLayout.vue` | Implemented. Not re-logged-in during this audit. The running UI was already calling protected occupancy routes successfully. |
| Find and recommend a room | `rooms.service` + `FindView.vue` | `deriveSituation`, `explainRecommendation`, `room-situation.spec.ts` | Implemented and covered by unit tests. Live search was not submitted in this audit. |
| Create, approve, cancel a booking | `bookings.service`, `BookingDialog.vue`, approvals view | `booking-rules.spec.ts` | Implemented and unit-tested for overlap and capacity. A new booking was not created, because that would change data. |
| Shared-seat versus whole-room booking | `booking-rules.ts` | Spec cases for partial capacity and exclusive `FULLY` rooms | Implemented in rules and tests. |
| Camera capture and upload | Sketch on Velxio, received by API | `captureAndUpload`, live `velxio/camera` logs | **Verified as a simulated device upload during this audit.** Physical camera not verified. |
| Person detection | Host Python YOLO, not the ESP32 | `VelxioVision`, `infer_frame.py`, `PersonDetector` | **Verified on the host** for the frames that arrived. Not on-board AI. |
| Presence state machine | Backend `FrameOccupancy` | `velxio-vision.spec.ts`; live log stored `PERSON_DETECTED` | Enter path verified live. Leave path implemented and unit-tested, not observed in the live log sample. |
| Occupancy versus booking classification | Backend `classifyPresence` | `occupancy-rules.spec.ts` | Implemented and unit-tested. Live sample only showed `OCCUPIED` from a person detection. |
| Current room status in the UI | `presentRoom` consumed by occupancy cards and room detail | Live `GET /occupancy/v1/rooms` and `GET .../live` returned 200 | Wired and being polled. This audit did not open the browser to read the pixels. |
| Last person time | Stored on current presence, shown on occupancy cards, bookings, and room detail | `lastPersonAt` in `presentRoom` and `BookingDetailView` | Implemented. Display depends on stored events. |
| 10-minute occupancy heatmap | Backend `buildHeatmap`, UI on booking detail | `bucketMs = 10 * 60 * 1000`, copy “Each block is 10 minutes” | Implemented. Not opened on a live booking in this audit. This is a display bucket, not the sensor period. The sketch captures about every 10 seconds. Repeated rows are stored on the observation interval, default 30 seconds. |
| Alerts: no-show, unbooked occupancy, overstay, device offline | `applyAlerts` and `OccupancyService.tick` every 15 seconds | `OccupancyMaintenanceService`, occupancy alert table in the UI | Implemented. Not each triggered live in this audit. |
| Early finish requires an administrator | `assessBooking`, confirm-early-finish action | `booking-lifecycle.spec.ts`, bookings and timetable views | Implemented and unit-tested. |
| Object sightings and item finder | YOLO labels stored by `insertSightings`; `ItemsView` | `FrameObjects` tests; occupancy page “Objects detected” | Implemented for labels the COCO model returns. Not a lost-and-found identity system. |
| MacBook camera agent | Separate Python process | `ai-occupancy/README.md`, `monitor.py` | Implemented as an alternate client. Not the board. |
| Synthetic Velxio event API | Backend only | `ingestVelxio`, `occupancy-velxio.spec.ts` | Implemented and integration-tested as `SYNTHETIC_SIGNAL`. Not used by the current sketch. |
| Microphone, audio processing, sound feedback | — | No matches in firmware, backend, or frontend | **Not implemented.** |
| On-board person model | — | Sketch has no classifier; it reads `data.person` from JSON | **Not implemented.** |

`timeline()` tells the UI that an `XIAO_ESP32S3_SENSE` device is “a synthetic signal” and “not YOLO inference”. Devices created for the Sense use that device type (`insertSenseDevice`), while the camera route stores `REAL_AI` when YOLO scores the frame. The history page can therefore describe a YOLO-scored Velxio frame as a synthetic signal. Event rows themselves keep `source` and `inferenceMode`. Judges should be shown the event source, not only that timeline sentence.

`occupancySourceLabel` renders `REAL_DEVICE` as the word “Device”. It does not say that the model ran on the API host.

---

## 6. User Interaction Evaluation

### A student or staff member

The dashboard offers “Find an available room” and shows rooms that are both unreserved and confirmed empty. Find-a-room asks for date, start, end, and number of people, with optional building, floor, type, and approval. Each result has a situation pill and a sentence that says why the room fits or why it does not. “Request this room” opens a booking dialog.

Room detail separates “Right now” from the catalog fields and, for occupancy viewers, shows the latest frame, a headline such as “A person is in the room”, and the confidence in the written report. Status language distinguishes reserved, occupied during a reservation, occupied without a booking, possible no-show, possible overstay, finished early, and camera offline. Offline and unknown are explicitly not called empty.

Booking detail shows whether a person was detected, the last detection time, and the 10-minute heatmap. Timetable colors include no-show and early-finish states.

### An administrator

Rooms, users, approvals, occupancy rules, alerts, and history are separate pages. Rules are explained in short notes: early-finish vacancy, no-show threshold, overstay grace, heartbeat timeout, and the fact that automatic no-show release stays off until enabled. Resolving an alert is a button on the alert row. Confirming an early finish is an explicit administrator action.

### Usability limits

- The occupancy page opens with MacBook-camera instructions even when the live sensor is the Velxio sketch. A presenter can confuse the two clients.
- Situation words are clear. The occupancy history page is denser: booking context and classification are both shown, and the inference note can contradict the camera path, as described above.
- People standing in the corridor only get the single on-board LED. There is no spoken or on-device text explaining free, booked, or overstaying. The useful explanation is in the web app.
- The product assumes a signed-in user. That matches a campus system. It is not a public kiosk.

Ease of use is strong for the web journeys that are actually built. It is not outstanding, because the sensing page still teaches the wrong client first and the board itself does not explain room state.

---

## 7. End-to-End Scenario Verification

| Scenario | Classification | Why |
|---|---|---|
| 1. A user books a room | Implemented, not re-executed live | `FindView` submits recommendations, `BookingDialog` posts a booking, rules reject conflicts. Covered by `booking-rules.spec.ts`. Creating a booking would have changed data, so it was not repeated. |
| 2. The system stores and displays the booking | Implemented, not re-executed live | Bookings list, detail, timetable, and dashboard “Your bookings” read the API. Dependent on scenario 1. |
| 3. Device or simulator produces an occupancy input | **Fully implemented and verified** for the camera upload | Sketch `captureAndUpload` plus live `POST /velxio/camera` with the sketch’s note format. Input is a picture, not a presence bit. |
| 4. Backend processes the event | **Fully implemented and verified** | Live log: frame saved, YOLO confidence returned, `PERSON_DETECTED` stored. |
| 5. Occupancy status is determined | **Fully implemented and verified** for “person present” | Live result `status=OCCUPIED`. Classification against a booking is `classifyPresence` and is unit-tested, not visible in that log line. |
| 6. Frontend can show the update | Implemented and being polled; screen not inspected | Within the same minute the API served `GET .../live`, room list, and dashboard with HTTP 200. `RoomDetailView` is written to show headline, status, and frame. This audit did not screenshot the page. |
| 7. Relevant booking and occupancy situations | See the rows below | |
| 8. A person can understand the result | Implemented in copy | `situationCopy` and `describeCamera` use plain sentences. Understanding depends on the web UI. |

| Additional situation | Classification | Execution |
|---|---|---|
| Person entering | **Fully implemented and verified** on the host/simulator path | `FrameOccupancy` returns `PERSON_DETECTED` on the first person. Observed in the API log. |
| Person leaving | Partially verified | `PERSON_LEFT` is produced only after the absence grace, on the server, from later empty frames. Unit-tested in `velxio-vision.spec.ts`. No `PERSON_LEFT` appeared in the log sample. |
| Ghost booking / booked but empty | Implemented and unit-tested, not live-verified | `BOOKED_BUT_VACANT` until no-show grace, then `POSSIBLE_NO_SHOW` if nobody was seen. UI labels and alerts exist. |
| Unauthorized occupancy | Implemented and unit-tested, not live-verified | `OCCUPIED_WITHOUT_BOOKING` in `classifyPresence` and `deriveSituation`, plus an alert. |
| Early departure | Implemented and unit-tested, not live-verified | `assessBooking` sets `suggestEarlyFinish` only after a person was seen and vacancy lasts long enough. Administrator confirmation is required. |
| Overstay | Implemented and unit-tested, not live-verified | `OCCUPIED_AFTER_BOOKING` and `overstayDue` after grace. Dashboard copy mentions a person outside an active reservation. |
| Room availability updates | Implemented and unit-tested | `deriveSituation` plus recommendations. A missing camera is not an available empty room. Live availability numbers were not read from the UI. |
| Last person detection | Implemented | `lastPersonAt` is stored and rendered. Not independently queried in this audit. |
| Occupancy history in 10-minute intervals | Implemented, not live-verified | `buildHeatmap` and the booking-detail legend. History table and day timeline also exist at event resolution, which is finer than 10 minutes. |

---

## 8. Board Capabilities Evaluation

The accepted board stand-in is the Seeed XIAO ESP32-S3 Sense sketch on Velxio (`https://velxio.dev/xiao-esp32s3-sense-simulator/`). Nothing in this audit was run on a physical XIAO.

| Capability | Implemented | Demonstrated in this audit | Where it runs | Purpose | Evidence |
|---|---|---|---|---|---|
| Camera input | Yes | Yes, as simulator traffic | Sketch capture. Sensor image is the simulator’s camera, not a room in a building. | Supply a JPEG for occupancy and object scoring | `esp_camera` config, `esp_camera_fb_get`, live multipart posts of about 6907-byte JPEGs |
| Person detection / embedded AI | No on the board | Host detection was demonstrated | API host, `ai-occupancy/infer_frame.py` | Decide person versus not, plus other COCO labels | Sketch only reads `data.person` and `data.confidence`. Log shows YOLO confidence. |
| Wi-Fi | Yes in the sketch | The HTTP call arrived. The radio was not measured. | Velxio virtual network `Velxio-GUEST`, then HTTP to the configured ngrok host | Reach the API | `WiFi.begin`, `HTTPClient`. API peer address was `127.0.0.1` after the tunnel. |
| Microphone / audio | No | No | — | — | No audio code in the sketch or elsewhere |
| LED feedback | Yes, one GPIO | Not visually confirmed | Sketch GPIO 21, active-low. Serial text says “GREEN”; the code only writes the one user LED on, off, or blinking. It is not an RGB LED. | On if person and confidence ≥ 0.70; two blinks if a person is reported below 0.70; off if no person; blink patterns on bad JSON or HTTP failure | `setLED`, `blinkLED` in `uploadPhoto` |
| Sound feedback | No | No | — | — | No buzzer, tone, or I2S code |
| Other GPIO / sensors | Only the LED pin | No | Sketch | LED only | Camera pins are the camera bus, not extra sensors |
| Device-to-backend communication | Yes | Yes | HTTP GET rooms, HTTP POST multipart camera | Room list and frames | Controller routes `velxio/rooms` and `velxio/camera`. Live posts succeeded with HTTP 200 in about 200 ms. |

The sketch does not send heartbeats on its own. The camera handler calls `reportCamera`, which sets `last_heartbeat` and `connection_status` when a frame is processed. A frame that fails before that call does not refresh the heartbeat.

---

## 9. On-Board Logic vs Backend Logic

### Device / simulator

Receives the room list and, after each upload, the JSON fields `success`, `data.person`, `data.confidence`, and `data.eventType`.

Detects nothing about people. It detects that a JPEG capture succeeded or failed.

Local decisions that do exist:

- reconnect Wi-Fi if the link drops
- retry the same room when upload fails, otherwise rotate through the fetched rooms
- treat confidence ≥ 0.70 as a steady LED, a weaker person flag as a blink, and no person as LED off
- blink on a malformed success payload or a failed HTTP status

It does not decide occupied versus booked, ghost booking, no-show, overstay, or early finish. It does not choose `PERSON_DETECTED` or `PERSON_LEFT`. Those strings are produced by `FrameOccupancy` on the server and echoed back.

### Backend

Receives the image and the room id. The host YOLO labels the frame. `FrameOccupancy` applies absence grace so a single empty frame does not clear the room. `classifyPresence` compares the result with bookings and sets:

- occupied with an active booking
- occupied with no booking
- occupied before a booking, inside the early-arrival window
- occupied after a booking
- booked but vacant, after the no-show grace if nobody was seen during the booking
- vacant

Alerts and the 15-second maintenance tick add no-show, overstay, unbooked occupancy, and device-offline. `assessBooking` computes last person time, vacancy duration, possible no-show, and early-finish suggestion. `buildTimeline` and `buildHeatmap` derive the day bar and the 10-minute buckets. PostgreSQL stores the rows. The frontend does not recalculate them.

### Frontend

Displays situation titles, occupancy cards, alerts, charts, the day timeline, the event table, the heatmap, and the latest marked frame. Administrator actions that change state are explicit: save rules, resolve an alert, approve a booking, confirm an early finish, start or stop the MacBook monitor. None of those are embedded decisions.

**Credit boundary:** host YOLO and booking intelligence are real product value. They are not on-board logic. The board’s own logic is capture, transport, room rotation, and a threshold on the returned confidence.

---

## 10. Simulation vs Physical Hardware

Simulation is an accepted demonstration method for this challenge. It still has to be named as simulation.

| Functionality | Execution location | Status |
|---|---|---|
| Person detection | API host, Python YOLO on the uploaded JPEG | Verified on the host. Not on the board. Camera image is simulated. |
| Occupancy events | Backend `FrameOccupancy` + `applyEvent`, stored in PostgreSQL | Verified for `PERSON_DETECTED` / `OCCUPIED`. Leave events partial. |
| LED feedback | Sketch GPIO 21, intended for the Velxio board model | Partial. Code is real. Lamp was not observed. Not a physical LED demo. |
| Sound feedback | Not present | Not implemented |
| Wi-Fi communication | Sketch Wi-Fi stack to `Velxio-GUEST`, HTTP via the configured tunnel | Partial. HTTP delivery verified. Physical radio not verified. Simulator network is the intended medium. |
| Booking management | Backend and browser | Verified by code and unit tests. Not a sensor function. |
| Ghost booking detection | Backend `classifyPresence` and booking lifecycle | Partial. Implemented and unit-tested. Not observed on the live simulator in this audit. |
| Occupancy classification | Backend | Partial in the same sense: rules verified by tests; live log confirmed only the occupied result of a person detection. |
| Camera capture | Velxio simulated camera, sketch `esp_camera` | Verified as simulated capture |
| Object labels | Host YOLO, stored as sightings | Implemented. Live log sample did not print an object line. |
| 10-minute history heatmap | Backend and booking page | Implemented. Display aggregation, not a board feature. |
| Synthetic presence API | Backend `ingestVelxio` | Implemented and integration-tested. Separate from the camera sketch. |
| MacBook webcam | Laptop camera and `monitor.py` | Implemented alternate. Not the challenge board. |
| Physical XIAO ESP32-S3 Sense | Not in the loop | Not demonstrated |

---

## 11. Official 30-Point Evaluation

Scale used: 1 basic, 3 solid, 5 outstanding. Scores are integers. Points are not given for hardware the chip could theoretically use.

| Criterion | Subcriterion | Maximum points | Your score |
|---|---|---:|---:|
| Creativity | Problem definition | 5 | 4 |
| Creativity | Originality of the idea | 5 | 4 |
| User interaction | Ease of use | 5 | 4 |
| User interaction | Working scenario | 5 | 4 |
| Board usage | Device capabilities | 5 | 3 |
| Board usage | On-board logic | 5 | 2 |
| **TOTAL** | | **30** | **21** |

### Creativity — problem definition — 4 / 5

The product defines a real campus problem and implements the awkward cases: find a room, do not treat a silent camera as empty, separate “reserved” from “someone is inside”, no-show, overstay, early finish, and last detection time. Users are students, staff, guests, and administrators, with different permissions.

Full marks would need the problem stated as clearly outside the UI as it is inside it. The repository README does not define the problem, the users, or the sensing limits. A judge who only reads the README learns nothing.

### Creativity — originality — 4 / 5

An ordinary booking system stops at the calendar. This one scores rooms by joining the calendar to presence, and it refuses several false shortcuts: offline is not vacant, a visited booking is not a no-show, early finish needs a person, and releasing a no-show is optional and off by default. The item list and the plain-language recommendation are extra, useful ideas.

Full marks would need the distinctive intelligence to be tighter and more honestly presented on the sensing path. Two clients, a synthetic event API, and a timeline sentence that can call a YOLO result synthetic dilute the idea in a demo. The originality is operational, not a new sensing method.

### User interaction — ease of use — 4 / 5

Find, request, approve, and read status are straightforward. Situation text is written for non-engineers. The room page shows the frame and a sentence, not only a code. Administrators can manage rooms, bookings, and occupancy without a separate tool.

Full marks are blocked by the occupancy page leading with the MacBook agent, by history copy that can mis-label the Velxio camera path, and by the lack of any in-room explanation beyond one LED. A first-time operator can still need someone to say which client is live.

### User interaction — working scenario — 4 / 5

The practical loop “simulator picture → host detection → stored occupied state → API the UI polls” was happening during the audit. Booking, classification, alerts, early finish, and the 10-minute heatmap are implemented and backed by focused tests.

Full marks need one witnessed pass that a judge can see without reading tests: book a room, show it reserved, show a person, show the matching situation, then show at least one of no-show, unbooked occupancy, or leaving. Those branches were not executed against the live simulator here, on purpose, because that would change bookings and presence. The leave event was also not in the log sample. One camera rotating across rooms must be narrated so judges do not think each room has its own sensor.

### Board usage — device capabilities — 3 / 5

The sketch uses the camera, Wi-Fi HTTP, and the user LED for a purpose that serves the product. That is a solid subset, and the camera upload was live. Microphone and sound are unused, so two capabilities the criterion asks about contribute nothing. Person detection must not be counted as a board capability. The LED behavior is coded, including a confidence threshold, but it was not seen, and the “GREEN” log text overclaims a single-color LED.

Outstanding would show more than one onboard modality actually behaving, with the LED (and sound, if claimed) visible in the simulator, and with detection location stated in the same breath.

### Board usage — on-board logic — 2 / 5

There is local logic: link recovery, room rotation, upload retry, and a three-way LED policy from the returned confidence. That is more than a wire that forwards a button.

It is not a solid score for this criterion. The board does not decide that a person is present. It does not compare presence with a booking. It does not know ghost bookings, overstay, or history. Those are the behaviors that make the project intelligent, and they run in NestJS and Python on the host. Giving them to “the board” would mis-score the challenge.

A 3 would require a real onboard decision about presence or about the room situation, even a small one, with the server only recording the result. A 5 would require that decision to be the primary one, with server logic clearly secondary.

---

## 12. Strengths of the Project

- The campus problem is implemented as behavior: availability, reservation, presence, and exceptions are different states with different sentences and different administrator actions.
- The system is careful with missing data. A dead camera becomes unknown or offline, not vacant. A no-show requires absence evidence. Early finish is not silent cancellation.
- The Velxio camera path is not a stub. Frames arrived, YOLO ran, events were stored, and the UI endpoints answered in the same session.
- The sketch is readable and does a complete client job: rooms, JPEG multipart, token header, JSON parse, LED, retry, and room rotation.
- Domain rules are covered by unit tests for classification, booking overlap, lifecycle, room situation, and frame tracking. The synthetic Velxio route has an integration test that also rejects forged “this was real AI” claims.
- The web app is a full product surface: roles, approvals, timetable, shared versus exclusive rooms, history, and alerts.

---

## 13. Weaknesses and Missing Evidence

- No on-board inference. The challenge’s “embedded AI” reading of the camera is done by YOLO on the API computer.
- No microphone and no sound.
- LED response was not visually confirmed. Comments and serial text say “GREEN” for a single active-low LED.
- Physical hardware was not demonstrated.
- Person-leaving, ghost booking, unauthorized occupancy, overstay, and early finish were not run on the live simulator during this audit.
- The history timeline can describe an `XIAO_ESP32S3_SENSE` device as a synthetic signal even when the stored camera event was `REAL_AI`.
- One simulated camera is assigned to many rooms in turn. Multi-room occupancy in a demo can be the same scene copied from room to room.
- The occupancy screen still documents the MacBook agent as the way monitoring works.
- The root README does not explain the project.
- The sketch contains a Wi-Fi name, a tunnel URL, and a device token in source. That is an operational risk and an easy thing for a judge to notice. This report does not repeat the token.

---

## 14. Potential Reasons for Losing Points

- Calling host YOLO “AI on the XIAO”. The sketch has no model.
- Calling the user LED a green status light, or claiming sound, without a visible demo.
- Letting the UI say the Sense path is only a synthetic signal while the demo is actually uploading frames for YOLO. Judges will trust the contradictory sentence.
- Demonstrating only `PERSON_DETECTED` and never a leave, a no-show, or an overstay. The working-scenario score then rests on a single happy path.
- Rotating one camera through every room without saying so. That looks like fake per-room sensors if it is discovered rather than explained.
- Spending the demo inside occupancy-rule settings instead of Find a room → booking → room page frame → situation sentence.
- A README that does not state the problem, so the written submission looks like a generic booking repo until someone runs it.

---

## 15. Final Judge's Assessment

This is a credible campus room assistant with a real booking product and a real, if host-side, vision pipeline behind the accepted simulator. It is ahead of a CRUD calendar. It is behind a project whose board detects a person and acts on that fact by itself.

I would accept the Velxio camera, the virtual Wi-Fi, and the simulated scene as valid evidence for the sensing demo. I would not accept the server classifier as on-board logic. I would ask the team to say, in one sentence at the start: the board takes the picture and lights the LED; this computer decides whether a person is in the frame and whether that agrees with the booking.

### Score and presentation notes

- **Total estimated score: 21 / 30.**
- **Strongest criterion:** Creativity of the solution (8 / 10). The problem is specific and the software treats the awkward room states as first-class cases.
- **Weakest criterion:** Use of the board (5 / 10), and inside it on-board logic (2 / 5). Transport and an LED policy are present. Interpretation is not.
- **Three features to demonstrate:**
  1. Find a room and show the plain-language situation, including that offline is not empty.
  2. The live Velxio frame on the room page, with the spoken split “simulator camera, YOLO on this computer, status stored by the API”.
  3. One exception the code really implements: occupied with no booking, or booked with nobody detected, using the existing labels rather than a new feature.
- **Limitations to disclose:**
  1. Person detection runs on the API host, not in the ESP32.
  2. The camera, Wi-Fi, and LED in this demo are the Velxio simulation, not a board in a room.
  3. There is no microphone and no sound.
  4. One sketch camera is applied to successive rooms; it is not one sensor per room.
  5. The LED is a single lamp. It was not part of the visual evidence in this audit, and it does not encode the booking situation, only the returned person flag.
- **How competitive the current implementation is:** Competitive as a software solution to a campus problem, and acceptable as a simulator-based sensing demo if the team is precise. It is not competitive against entries that keep detection and a visible local response on the board and then use the server only to record and display. The points at risk are concentrated in the 10 board-usage points, not in the idea or the web application.

---

## Audit boundaries

- No files except this report were added or edited. No packages were installed. No environment variables or database rows were changed. No booking or occupancy command was sent by the reviewer.
- The API log was already being written by `./dev.sh` before this review. Those lines are observational evidence.
- Unit and integration tests were read, not executed. The Velxio integration test creates and deletes rooms, so running it would have violated the audit constraint.
- Browser pixels were not inspected. Frontend behavior is taken from the Vue components and from the successful GET requests in the log.
- Physical hardware, the Velxio page, and the LED were not observed.

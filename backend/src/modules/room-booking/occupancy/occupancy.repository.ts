import { Inject, Injectable } from '@nestjs/common';
import { IDatabase, ITask } from 'pg-promise';
import { OccupancySettings, ScheduleBooking } from './occupancy-rules';

type Conn = IDatabase<any> | ITask<any>;

@Injectable()
export class OccupancyRepository {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  settings(conn: Conn = this.db): Promise<OccupancySettings> {
    return conn.one(
      `
        SELECT periodic_interval_seconds AS "periodicIntervalSeconds",
               heartbeat_timeout_seconds AS "heartbeatTimeoutSeconds",
               no_show_grace_minutes AS "noShowGraceMinutes",
               overstay_grace_minutes AS "overstayGraceMinutes",
               early_arrival_minutes AS "earlyArrivalMinutes",
               retention_days AS "retentionDays",
               early_finish_vacancy_minutes AS "earlyFinishVacancyMinutes",
               early_finish_alerts_enabled AS "earlyFinishAlertsEnabled",
               auto_no_show_release_enabled AS "autoNoShowReleaseEnabled"
        FROM occupancy_settings
        WHERE id = 1
      `,
    );
  }

  updateSettings(patch: Partial<OccupancySettings>) {
    return this.db.one(
      `
        UPDATE occupancy_settings
        SET periodic_interval_seconds = COALESCE($1, periodic_interval_seconds),
            heartbeat_timeout_seconds = COALESCE($2, heartbeat_timeout_seconds),
            no_show_grace_minutes = COALESCE($3, no_show_grace_minutes),
            overstay_grace_minutes = COALESCE($4, overstay_grace_minutes),
            early_arrival_minutes = COALESCE($5, early_arrival_minutes),
            retention_days = COALESCE($6, retention_days),
            early_finish_vacancy_minutes = COALESCE($7, early_finish_vacancy_minutes),
            early_finish_alerts_enabled = COALESCE($8, early_finish_alerts_enabled),
            auto_no_show_release_enabled = COALESCE($9, auto_no_show_release_enabled)
        WHERE id = 1
        RETURNING periodic_interval_seconds AS "periodicIntervalSeconds",
                  heartbeat_timeout_seconds AS "heartbeatTimeoutSeconds",
                  no_show_grace_minutes AS "noShowGraceMinutes",
                  overstay_grace_minutes AS "overstayGraceMinutes",
                  early_arrival_minutes AS "earlyArrivalMinutes",
                  retention_days AS "retentionDays",
                  early_finish_vacancy_minutes AS "earlyFinishVacancyMinutes",
                  early_finish_alerts_enabled AS "earlyFinishAlertsEnabled",
                  auto_no_show_release_enabled AS "autoNoShowReleaseEnabled"
      `,
      [
        patch.periodicIntervalSeconds ?? null,
        patch.heartbeatTimeoutSeconds ?? null,
        patch.noShowGraceMinutes ?? null,
        patch.overstayGraceMinutes ?? null,
        patch.earlyArrivalMinutes ?? null,
        patch.retentionDays ?? null,
        patch.earlyFinishVacancyMinutes ?? null,
        patch.earlyFinishAlertsEnabled ?? null,
        patch.autoNoShowReleaseEnabled ?? null,
      ],
    );
  }

  lockDeviceByHash(tokenHash: string, conn: Conn) {
    return conn.oneOrNone(
      `
        SELECT d.id,
               d.room_id AS "roomId",
               d.name,
               d.device_type AS "deviceType",
               d.state,
               d.simulator_enabled AS "simulatorEnabled",
               d.observation_interval_seconds AS "observationIntervalSeconds"
        FROM room_devices d
        WHERE d.token_hash = $1
        FOR UPDATE
      `,
      [tokenHash],
    );
  }

  findActiveDevice(roomId: string, conn: Conn = this.db) {
    return conn.oneOrNone(
      `
        SELECT d.id,
               d.room_id AS "roomId",
               d.name,
               d.device_type AS "deviceType",
               d.token_prefix AS "tokenPrefix",
               d.connection_status AS "connectionStatus",
               d.last_heartbeat AS "lastHeartbeat",
               d.simulator_enabled AS "simulatorEnabled",
               d.monitoring_enabled AS "monitoringEnabled",
               COALESCE(d.model_name, 'yolo26n.pt') AS "modelName",
               COALESCE(d.confidence_threshold, 0.5) AS "confidenceThreshold",
               COALESCE(d.absence_grace_seconds, 10) AS "absenceGraceSeconds",
               COALESCE(d.observation_interval_seconds, 30) AS "observationIntervalSeconds",
               COALESCE(d.detection_interval_seconds, 2) AS "detectionIntervalSeconds",
               d.state
        FROM room_devices d
        WHERE d.room_id = $1 AND d.state = 1
      `,
      [roomId],
    );
  }

  insertDevice(
    input: { roomId: string; name: string; tokenHash: string; tokenPrefix: string },
    conn: Conn = this.db,
  ) {
    return conn.one(
      `
        INSERT INTO room_devices (room_id, name, token_hash, token_prefix)
        VALUES ($1, $2, $3, $4)
        RETURNING id, room_id AS "roomId", name, token_prefix AS "tokenPrefix"
      `,
      [input.roomId, input.name, input.tokenHash, input.tokenPrefix],
    );
  }

  lockActiveDevice(roomId: string, conn: Conn) {
    return conn.oneOrNone(
      `
        SELECT d.id,
               d.room_id AS "roomId",
               d.name,
               d.device_type AS "deviceType",
               d.state,
               d.observation_interval_seconds AS "observationIntervalSeconds"
        FROM room_devices d
        WHERE d.room_id = $1 AND d.state = 1
        FOR UPDATE
      `,
      [roomId],
    );
  }

  insertSenseDevice(
    input: { roomId: string; name: string; tokenHash: string; tokenPrefix: string },
    conn: Conn,
  ) {
    return conn.one(
      `
        INSERT INTO room_devices (
          room_id, name, device_type, token_hash, token_prefix
        ) VALUES (
          $1, $2, 'XIAO_ESP32S3_SENSE', $3, $4
        )
        RETURNING id,
                  room_id AS "roomId",
                  name,
                  device_type AS "deviceType",
                  observation_interval_seconds AS "observationIntervalSeconds"
      `,
      [input.roomId, input.name, input.tokenHash, input.tokenPrefix],
    );
  }

  listVelxioRooms() {
    return this.db.any(
      `
        SELECT r.id,
               r.building,
               r.room_number AS "roomNumber",
               r.description,
               r.room_type AS "roomType",
               r.booking_type AS "bookingType",
               r.capacity,
               d.id AS "deviceId",
               d.name AS "deviceName",
               d.device_type AS "deviceType",
               d.connection_status AS "connectionStatus"
        FROM rooms r
        LEFT JOIN room_devices d
          ON d.room_id = r.id AND d.state = 1
        WHERE r.state = 1
          AND (d.id IS NULL OR d.device_type = 'XIAO_ESP32S3_SENSE')
        ORDER BY r.building NULLS LAST, r.room_number NULLS LAST
      `,
    );
  }

  rotateToken(roomId: string, tokenHash: string, tokenPrefix: string) {
    return this.db.oneOrNone(
      `
        UPDATE room_devices
        SET token_hash = $2, token_prefix = $3
        WHERE room_id = $1 AND state = 1
        RETURNING id, room_id AS "roomId", name, token_prefix AS "tokenPrefix"
      `,
      [roomId, tokenHash, tokenPrefix],
    );
  }

  setSimulator(roomId: string, enabled: boolean) {
    return this.db.oneOrNone(
      `
        UPDATE room_devices
        SET simulator_enabled = $2,
            last_heartbeat = CASE WHEN $2 THEN now() ELSE last_heartbeat END,
            connection_status = CASE WHEN $2 THEN 'ONLINE' ELSE connection_status END
        WHERE room_id = $1 AND state = 1
        RETURNING id,
                  room_id AS "roomId",
                  name,
                  token_hash AS "tokenHash",
                  simulator_enabled AS "simulatorEnabled",
                  connection_status AS "connectionStatus"
      `,
      [roomId, enabled],
    );
  }

  async touchHeartbeat(deviceId: string, conn: Conn = this.db) {
    await conn.none(
      `
        UPDATE room_devices
        SET last_heartbeat = now(), connection_status = 'ONLINE'
        WHERE id = $1 AND state = 1
      `,
      [deviceId],
    );
    await conn.none(
      `
        UPDATE room_presence_current
        SET device_status = 'ONLINE', updated_at = now()
        WHERE device_id = $1
      `,
      [deviceId],
    );
  }

  bookingsNear(roomId: string, at: Date, timeZone: string, conn: Conn) {
    return conn.any<ScheduleBooking>(
      `
        SELECT rb.id,
               (rb.date + rb.start_hour) AT TIME ZONE $2 AS "startAt",
               (rb.date + rb.end_hour) AT TIME ZONE $2 AS "endAt"
        FROM room_bookings rb
        WHERE rb.room_id = $1
          AND rb.state = 1
          AND rb.status IN ('APPROVED', 'UNDER_REVIEW')
          AND rb.date BETWEEN (($3::timestamptz AT TIME ZONE $2)::date - 1)
                          AND (($3::timestamptz AT TIME ZONE $2)::date + 1)
      `,
      [roomId, timeZone, at],
    );
  }

  async personSeenDuring(roomId: string, start: Date, end: Date, conn: Conn) {
    const row = await conn.one<{ seen: boolean }>(
      `
        SELECT EXISTS (
          SELECT 1
          FROM room_occupancy_events
          WHERE room_id = $1
            AND occupancy_status = 'OCCUPIED'
            AND detected_at >= $2
            AND detected_at < $3
        ) AS seen
      `,
      [roomId, start, end],
    );
    return row.seen;
  }

  latestEvent(roomId: string, conn: Conn) {
    return conn.oneOrNone(
      `
        SELECT id,
               occupancy_status AS "occupancyStatus",
               detected_at AS "detectedAt",
               booking_context AS "bookingContext"
        FROM room_occupancy_events
        WHERE room_id = $1
        ORDER BY detected_at DESC
        LIMIT 1
      `,
      [roomId],
    );
  }

  async insertEvent(input: {
    roomId: string;
    deviceId: string;
    occupancyStatus: string;
    eventType: string;
    observationKind: string;
    confidence: number | null;
    detectedAt: Date;
    bookingId: string | null;
    bookingContext: string;
    classification: string;
    source: string;
    inferenceMode: string;
    modelName: string | null;
  }, conn: Conn) {
    const created = await conn.oneOrNone(
      `
        INSERT INTO room_occupancy_events (
          room_id, device_id, occupancy_status, event_type, observation_kind,
          confidence, detected_at, booking_id, booking_context, classification,
          source, inference_mode, model_name
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
        )
        ON CONFLICT (device_id, detected_at, event_type) DO NOTHING
        RETURNING id, occupancy_status AS "occupancyStatus",
                  event_type AS "eventType", observation_kind AS "observationKind",
                  confidence, detected_at AS "detectedAt",
                  booking_id AS "bookingId", booking_context AS "bookingContext",
                  classification, source, inference_mode AS "inferenceMode",
                  model_name AS "modelName"
      `,
      [
        input.roomId,
        input.deviceId,
        input.occupancyStatus,
        input.eventType,
        input.observationKind,
        input.confidence,
        input.detectedAt,
        input.bookingId,
        input.bookingContext,
        input.classification,
        input.source,
        input.inferenceMode,
        input.modelName,
      ],
    );
    if (created) return { duplicate: false, event: created };
    const existing = await conn.one(
      `
        SELECT id, occupancy_status AS "occupancyStatus",
               event_type AS "eventType", observation_kind AS "observationKind",
               confidence, detected_at AS "detectedAt",
               booking_id AS "bookingId", booking_context AS "bookingContext",
               classification, source, inference_mode AS "inferenceMode"
        FROM room_occupancy_events
        WHERE device_id = $1 AND detected_at = $2 AND event_type = $3
      `,
      [input.deviceId, input.detectedAt, input.eventType],
    );
    return { duplicate: true, event: existing };
  }

  current(roomId: string, conn: Conn) {
    return conn.oneOrNone(
      `
        SELECT room_id AS "roomId",
               presence_status AS "presenceStatus",
               last_observed_at AS "lastObservedAt",
               device_status AS "deviceStatus",
               classification
        FROM room_presence_current
        WHERE room_id = $1
      `,
      [roomId],
    );
  }

  upsertCurrent(input: {
    roomId: string;
    deviceId: string;
    personDetected: boolean;
    presenceStatus: string;
    source: string;
    observedAt: Date;
    deviceStatus: string;
    bookingContext: string;
    bookingId: string | null;
    classification: string;
  }, conn: Conn) {
    return conn.none(
      `
        INSERT INTO room_presence_current (
          room_id, person_detected, presence_status, source, last_seen_at,
          device_id, last_person_at, last_vacant_at, last_observed_at,
          device_status, booking_context, booking_id, classification, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5::timestamptz, $6,
          CASE WHEN $2 THEN $5::timestamptz ELSE NULL END,
          CASE WHEN $2 THEN NULL ELSE $5::timestamptz END,
          $5::timestamptz, $7, $8, $9, $10, now()
        )
        ON CONFLICT (room_id) DO UPDATE
        SET person_detected = EXCLUDED.person_detected,
            presence_status = EXCLUDED.presence_status,
            source = EXCLUDED.source,
            last_seen_at = EXCLUDED.last_seen_at,
            device_id = EXCLUDED.device_id,
            last_person_at = CASE
              WHEN EXCLUDED.person_detected THEN EXCLUDED.last_seen_at
              ELSE room_presence_current.last_person_at
            END,
            last_vacant_at = CASE
              WHEN EXCLUDED.person_detected THEN room_presence_current.last_vacant_at
              ELSE EXCLUDED.last_seen_at
            END,
            last_observed_at = EXCLUDED.last_observed_at,
            device_status = EXCLUDED.device_status,
            booking_context = EXCLUDED.booking_context,
            booking_id = EXCLUDED.booking_id,
            classification = EXCLUDED.classification,
            updated_at = now()
        WHERE room_presence_current.last_observed_at IS NULL
           OR room_presence_current.last_observed_at <= EXCLUDED.last_observed_at
      `,
      [
        input.roomId,
        input.personDetected,
        input.presenceStatus,
        input.source,
        input.observedAt,
        input.deviceId,
        input.deviceStatus,
        input.bookingContext,
        input.bookingId,
        input.classification,
      ],
    );
  }

  async ensureAlert(input: {
    roomId: string;
    deviceId: string | null;
    bookingId: string | null;
    alertType: string;
    description: string;
    alertAt: Date;
  }, conn: Conn = this.db) {
    await conn.none(
      `
        INSERT INTO room_occupancy_alerts (
          room_id, device_id, booking_id, alert_type, description, alert_at
        )
        SELECT $1, $2, $3, $4, $5, $6
        WHERE NOT EXISTS (
          SELECT 1
          FROM room_occupancy_alerts
          WHERE room_id = $1
            AND alert_type = $4
            AND resolution_status = 'OPEN'
            AND booking_id IS NOT DISTINCT FROM $3::uuid
        )
      `,
      [
        input.roomId,
        input.deviceId,
        input.bookingId,
        input.alertType,
        input.description,
        input.alertAt,
      ],
    );
  }

  resolveAlerts(
    roomId: string,
    types: string[],
    bookingId: string | null,
    conn: Conn = this.db,
  ) {
    return conn.none(
      `
        UPDATE room_occupancy_alerts
        SET resolution_status = 'RESOLVED', resolved_at = now()
        WHERE room_id = $1
          AND resolution_status = 'OPEN'
          AND alert_type = ANY($2::varchar[])
          AND ($3::uuid IS NULL OR booking_id = $3::uuid)
      `,
      [roomId, types, bookingId],
    );
  }

  resolveAlert(id: string) {
    return this.db.oneOrNone(
      `
        UPDATE room_occupancy_alerts
        SET resolution_status = 'RESOLVED', resolved_at = now()
        WHERE id = $1 AND resolution_status = 'OPEN'
        RETURNING id
      `,
      [id],
    );
  }

  listRooms() {
    return this.db.any(
      `
        SELECT r.id,
               r.building,
               r.room_number AS "roomNumber",
               r.capacity,
               d.id AS "deviceId",
               d.name AS "deviceName",
               d.device_type AS "deviceType",
               d.token_prefix AS "tokenPrefix",
               d.connection_status AS "connectionStatus",
               d.last_heartbeat AS "lastHeartbeat",
               d.simulator_enabled AS "simulatorEnabled",
               d.monitoring_enabled AS "monitoringEnabled",
               d.camera_index AS "cameraIndex",
               d.confidence_threshold AS "confidenceThreshold",
               d.detection_interval_seconds AS "detectionIntervalSeconds",
               d.absence_grace_seconds AS "absenceGraceSeconds",
               d.observation_interval_seconds AS "observationIntervalSeconds",
               d.model_name AS "modelName",
               d.last_fps AS "lastFps",
               p.presence_status AS "presenceStatus",
               p.person_detected AS "personDetected",
               p.booking_context AS "bookingContext",
               p.classification,
               p.last_person_at AS "lastPersonAt",
               p.last_vacant_at AS "lastVacantAt",
               p.last_observed_at AS "lastObservedAt",
               p.device_status AS "deviceStatus",
               p.source,
               p.last_confidence AS "lastConfidence",
               b.id AS "bookingId",
               to_char(b.date, 'YYYY-MM-DD') AS "bookingDate",
               to_char(b.start_hour, 'HH24:MI') AS "bookingStart",
               to_char(b.end_hour, 'HH24:MI') AS "bookingEnd",
               b.status AS "bookingStatus",
               b.description AS "bookingDescription"
        FROM room_devices d
        JOIN rooms r ON r.id = d.room_id
        LEFT JOIN room_presence_current p ON p.room_id = r.id
        LEFT JOIN LATERAL (
          SELECT rb.*
          FROM room_bookings rb
          WHERE rb.room_id = r.id
            AND rb.state = 1
            AND rb.status IN ('APPROVED', 'UNDER_REVIEW')
            AND rb.date = CURRENT_DATE
            AND rb.start_hour <= LOCALTIME
            AND rb.end_hour > LOCALTIME
          ORDER BY rb.start_hour
          LIMIT 1
        ) b ON true
        WHERE d.state = 1
        ORDER BY r.building NULLS LAST, r.room_number NULLS LAST
      `,
    );
  }

  history(roomId: string, limit: number, offset: number, date: string | null, timeZone: string) {
    const values: unknown[] = [roomId];
    let dateClause = '';
    if (date) {
      values.push(date, timeZone);
      dateClause = `AND (e.detected_at AT TIME ZONE $3)::date = $2::date`;
    }
    return this.db.task(async (t) => {
      const total = (await t.one(
        `SELECT count(*)::int AS count FROM room_occupancy_events e WHERE e.room_id = $1 ${dateClause}`,
        values,
      )) as { count: number };
      const items = await t.any(
        `
          SELECT e.id,
                 e.occupancy_status AS "occupancyStatus",
                 e.event_type AS "eventType",
                 e.observation_kind AS "observationKind",
                 e.confidence,
                 e.detected_at AS "detectedAt",
                 e.booking_id AS "bookingId",
                 e.booking_context AS "bookingContext",
                 e.classification,
                 e.source,
                 e.inference_mode AS "inferenceMode",
                 e.model_name AS "modelName"
          FROM room_occupancy_events e
          WHERE e.room_id = $1 ${dateClause}
          ORDER BY e.detected_at DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}
        `,
        [...values, limit, offset],
      );
      return { total: total.count, items };
    });
  }

  eventsForDay(roomId: string, dayStart: Date, dayEnd: Date) {
    return this.db.task(async (t) => {
      const prior = await t.oneOrNone(
        `
          SELECT detected_at AS "detectedAt",
                 occupancy_status AS "occupancyStatus",
                 booking_context AS "bookingContext",
                 booking_id AS "bookingId"
          FROM room_occupancy_events
          WHERE room_id = $1 AND detected_at < $2
          ORDER BY detected_at DESC
          LIMIT 1
        `,
        [roomId, dayStart],
      );
      const events = await t.any(
        `
          SELECT detected_at AS "detectedAt",
                 occupancy_status AS "occupancyStatus",
                 booking_context AS "bookingContext",
                 booking_id AS "bookingId",
                 classification
          FROM room_occupancy_events
          WHERE room_id = $1 AND detected_at >= $2 AND detected_at < $3
          ORDER BY detected_at
        `,
        [roomId, dayStart, dayEnd],
      );
      return { prior, events };
    });
  }

  bookingsForDay(roomId: string, date: string, timeZone: string) {
    return this.db.any(
      `
        SELECT rb.id,
               (rb.date + rb.start_hour) AT TIME ZONE $3 AS "startAt",
               (rb.date + rb.end_hour) AT TIME ZONE $3 AS "endAt",
               to_char(rb.start_hour, 'HH24:MI') AS "startHour",
               to_char(rb.end_hour, 'HH24:MI') AS "endHour",
               rb.status,
               rb.description
        FROM room_bookings rb
        WHERE rb.room_id = $1
          AND rb.state = 1
          AND rb.status IN ('APPROVED', 'UNDER_REVIEW')
          AND rb.date = $2::date
        ORDER BY rb.start_hour
      `,
      [roomId, date, timeZone],
    );
  }

  listAlerts(status: string | undefined, limit: number, offset: number) {
    const values: unknown[] = [];
    const where = ['1 = 1'];
    if (status) {
      values.push(status);
      where.push(`a.resolution_status = $${values.length}`);
    }
    return this.db.task(async (t) => {
      const total = (await t.one(
        `SELECT count(*)::int AS count FROM room_occupancy_alerts a WHERE ${where.join(' AND ')}`,
        values,
      )) as { count: number };
      const items = await t.any(
        `
          SELECT a.id,
                 a.room_id AS "roomId",
                 r.building,
                 r.room_number AS "roomNumber",
                 a.booking_id AS "bookingId",
                 a.alert_type AS "alertType",
                 a.description,
                 a.alert_at AS "alertAt",
                 a.resolution_status AS "resolutionStatus"
          FROM room_occupancy_alerts a
          JOIN rooms r ON r.id = a.room_id
          WHERE ${where.join(' AND ')}
          ORDER BY a.alert_at DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}
        `,
        [...values, limit, offset],
      );
      return { total: total.count, items };
    });
  }

  refreshSimulators() {
    return this.db.none(
      `
        UPDATE room_devices
        SET last_heartbeat = now(), connection_status = 'ONLINE'
        WHERE state = 1 AND simulator_enabled = true
      `,
    );
  }

  markOffline(timeoutSeconds: number) {
    return this.db.any<{ id: string; roomId: string; name: string }>(
      `
        UPDATE room_devices
        SET connection_status = 'OFFLINE'
        WHERE state = 1
          AND connection_status <> 'OFFLINE'
          AND (
            last_heartbeat IS NULL
            OR last_heartbeat < now() - ($1 || ' seconds')::interval
          )
        RETURNING id, room_id AS "roomId", name
      `,
      [String(timeoutSeconds)],
    );
  }

  markPresenceOffline(deviceIds: string[]) {
    if (!deviceIds.length) return Promise.resolve();
    return this.db.none(
      `
        UPDATE room_presence_current
        SET device_status = 'OFFLINE', updated_at = now()
        WHERE device_id = ANY($1::uuid[])
      `,
      [deviceIds],
    );
  }

  onlineDevices() {
    return this.db.any<{ id: string; roomId: string }>(
      `
        SELECT id, room_id AS "roomId"
        FROM room_devices
        WHERE state = 1 AND connection_status = 'ONLINE'
      `,
    );
  }

  noShowCandidates(timeZone: string, graceMinutes: number) {
    return this.db.any(
      `
        SELECT rb.id,
               rb.room_id AS "roomId",
               d.id AS "deviceId",
               r.building,
               r.room_number AS "roomNumber",
               to_char(rb.start_hour, 'HH24:MI') AS "startHour",
               to_char(rb.end_hour, 'HH24:MI') AS "endHour",
               (rb.date + rb.start_hour) AT TIME ZONE $1 AS "startAt"
        FROM room_bookings rb
        JOIN room_devices d ON d.room_id = rb.room_id AND d.state = 1 AND d.connection_status = 'ONLINE'
        JOIN rooms r ON r.id = rb.room_id
        WHERE rb.state = 1
          AND rb.status IN ('APPROVED', 'UNDER_REVIEW')
          AND rb.date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE
          AND (rb.date + rb.start_hour) AT TIME ZONE $1
              + ($2 || ' minutes')::interval <= now()
          AND NOT EXISTS (
            SELECT 1 FROM room_occupancy_events e
            WHERE e.room_id = rb.room_id
              AND e.occupancy_status = 'OCCUPIED'
              AND e.detected_at >= (rb.date + rb.start_hour) AT TIME ZONE $1
              AND e.detected_at < (rb.date + rb.end_hour) AT TIME ZONE $1
          )
          AND NOT EXISTS (
            SELECT 1 FROM room_occupancy_alerts a
            WHERE a.booking_id = rb.id AND a.alert_type = 'POSSIBLE_NO_SHOW'
          )
      `,
      [timeZone, String(graceMinutes)],
    );
  }

  overstayCandidates(graceMinutes: number) {
    return this.db.any(
      `
        SELECT p.room_id AS "roomId",
               p.device_id AS "deviceId",
               p.booking_id AS "bookingId",
               r.building,
               r.room_number AS "roomNumber",
               to_char(rb.end_hour, 'HH24:MI') AS "endHour"
        FROM room_presence_current p
        JOIN room_devices d ON d.id = p.device_id AND d.state = 1 AND d.connection_status = 'ONLINE'
        JOIN room_bookings rb ON rb.id = p.booking_id
        JOIN rooms r ON r.id = p.room_id
        WHERE p.presence_status = 'OCCUPIED'
          AND p.booking_context = 'AFTER_BOOKING'
          AND (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE')
              + ($1 || ' minutes')::interval <= now()
          AND NOT EXISTS (
            SELECT 1 FROM room_occupancy_alerts a
            WHERE a.booking_id = p.booking_id AND a.alert_type = 'POSSIBLE_OVERSTAY'
          )
      `,
      [String(graceMinutes)],
    );
  }

  unbookedCandidates() {
    return this.db.any(
      `
        SELECT p.room_id AS "roomId",
               p.device_id AS "deviceId",
               r.building,
               r.room_number AS "roomNumber"
        FROM room_presence_current p
        JOIN room_devices d ON d.id = p.device_id AND d.state = 1 AND d.connection_status = 'ONLINE'
        JOIN rooms r ON r.id = p.room_id
        WHERE p.classification = 'OCCUPIED_WITHOUT_BOOKING'
          AND NOT EXISTS (
            SELECT 1 FROM room_occupancy_alerts a
            WHERE a.room_id = p.room_id
              AND a.alert_type = 'OCCUPIED_WITHOUT_BOOKING'
              AND a.resolution_status = 'OPEN'
          )
      `,
    );
  }

  pruneEvents(retentionDays: number) {
    return this.db.none(
      `
        DELETE FROM room_occupancy_events
        WHERE detected_at < now() - ($1 || ' days')::interval
      `,
      [String(retentionDays)],
    );
  }

  eventsSince(start: Date) {
    return this.db.any(
      `
        SELECT room_id AS "roomId",
               detected_at AS "detectedAt",
               occupancy_status AS "occupancyStatus",
               booking_context AS "bookingContext"
        FROM room_occupancy_events
        WHERE detected_at >= $1
        ORDER BY room_id, detected_at
      `,
      [start],
    );
  }

  insertCamera(input: {
    roomId: string;
    name: string;
    tokenHash: string;
    tokenPrefix: string;
    cameraIndex: number;
    confidenceThreshold: number;
    detectionIntervalSeconds: number;
    absenceGraceSeconds: number;
    observationIntervalSeconds: number;
    modelName: string;
  }) {
    return this.db.one(
      `
        INSERT INTO room_devices (
          room_id, name, device_type, token_hash, token_prefix,
          camera_index, confidence_threshold, detection_interval_seconds,
          absence_grace_seconds, observation_interval_seconds, model_name
        ) VALUES (
          $1, $2, 'LOCAL_CAMERA', $3, $4, $5, $6, $7, $8, $9, $10
        )
        RETURNING id, room_id AS "roomId", name, token_prefix AS "tokenPrefix"
      `,
      [
        input.roomId,
        input.name,
        input.tokenHash,
        input.tokenPrefix,
        input.cameraIndex,
        input.confidenceThreshold,
        input.detectionIntervalSeconds,
        input.absenceGraceSeconds,
        input.observationIntervalSeconds,
        input.modelName,
      ],
    );
  }

  updateCamera(roomId: string, input: {
    cameraIndex: number;
    confidenceThreshold: number;
    detectionIntervalSeconds: number;
    absenceGraceSeconds: number;
    observationIntervalSeconds: number;
  }) {
    return this.db.oneOrNone(
      `
        UPDATE room_devices
        SET camera_index = $2,
            confidence_threshold = $3,
            detection_interval_seconds = $4,
            absence_grace_seconds = $5,
            observation_interval_seconds = $6
        WHERE room_id = $1 AND state = 1 AND device_type = 'LOCAL_CAMERA'
        RETURNING id
      `,
      [
        roomId,
        input.cameraIndex,
        input.confidenceThreshold,
        input.detectionIntervalSeconds,
        input.absenceGraceSeconds,
        input.observationIntervalSeconds,
      ],
    );
  }

  setMonitoring(roomId: string, enabled: boolean) {
    return this.db.oneOrNone(
      `
        UPDATE room_devices
        SET monitoring_enabled = $2,
            connection_status = CASE WHEN $2 THEN 'ONLINE' ELSE 'STOPPED' END
        WHERE room_id = $1 AND state = 1 AND device_type = 'LOCAL_CAMERA'
        RETURNING id, monitoring_enabled AS "monitoringEnabled"
      `,
      [roomId, enabled],
    );
  }

  agentConfig(tokenHash: string) {
    return this.db.oneOrNone(
      `
        SELECT d.id AS "deviceId",
               d.room_id AS "roomId",
               d.name AS "deviceName",
               COALESCE(r.building, '') || ' ' || COALESCE(r.room_number, '') AS "roomName",
               d.monitoring_enabled AS "monitoringEnabled",
               d.camera_index AS "cameraIndex",
               d.confidence_threshold AS "confidenceThreshold",
               d.detection_interval_seconds AS "detectionIntervalSeconds",
               d.absence_grace_seconds AS "absenceGraceSeconds",
               COALESCE(d.observation_interval_seconds, 30) AS "observationIntervalSeconds",
               COALESCE(d.model_name, 'yolo26n.pt') AS "modelName"
        FROM room_devices d
        JOIN rooms r ON r.id = d.room_id
        WHERE d.token_hash = $1 AND d.state = 1 AND d.device_type = 'LOCAL_CAMERA'
      `,
      [tokenHash],
    );
  }

  reportCamera(deviceId: string, cameraOk: boolean, fps: number | null, lastConfidence: number | null) {
    return this.db.tx(async (t) => {
      await t.none(
        `
          UPDATE room_devices
          SET last_heartbeat = now(),
              connection_status = CASE WHEN $2 THEN 'ONLINE' ELSE 'CAMERA_OFFLINE' END,
              last_fps = COALESCE($3, last_fps)
          WHERE id = $1 AND state = 1
        `,
        [deviceId, cameraOk, fps],
      );
      await t.none(
        `
          UPDATE room_presence_current
          SET device_status = CASE WHEN $2 THEN 'ONLINE' ELSE 'CAMERA_OFFLINE' END,
              last_confidence = COALESCE($3, last_confidence),
              updated_at = now()
          WHERE device_id = $1
        `,
        [deviceId, cameraOk, lastConfidence],
      );
    });
  }

  insertSightings(input: {
    roomId: string;
    deviceId: string;
    detectedAt: Date;
    personPresent: boolean;
    modelName: string;
    objects: { label: string; category: string; confidence: number; sightingType: string }[];
  }) {
    return this.db.tx(async (t) => {
      for (const object of input.objects) {
        await t.none(
          `
            INSERT INTO room_object_sightings (
              room_id, device_id, label, category, confidence, sighting_type,
              person_present, detected_at, model_name
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (device_id, label, detected_at, sighting_type) DO NOTHING
          `,
          [
            input.roomId,
            input.deviceId,
            object.label,
            object.category,
            object.confidence,
            object.sightingType,
            input.personPresent,
            input.detectedAt,
            input.modelName,
          ],
        );
      }
    });
  }

  visitWindow(roomId: string, date: string, start: string, end: string, timeZone: string) {
    return this.db.task(async (t) => {
      const bounds = await t.one(
        `
          SELECT ($2::date + $3::time) AT TIME ZONE $5 AS "startAt",
                 ($2::date + $4::time) AT TIME ZONE $5 AS "endAt"
        `,
        [roomId, date, start, end, timeZone],
      );
      const prior = await t.oneOrNone(
        `
          SELECT detected_at AS "detectedAt",
                 occupancy_status AS "occupancyStatus",
                 confidence
          FROM room_occupancy_events
          WHERE room_id = $1 AND detected_at < $2
          ORDER BY detected_at DESC
          LIMIT 1
        `,
        [roomId, bounds.startAt],
      );
      const events = await t.any(
        `
          SELECT detected_at AS "detectedAt",
                 occupancy_status AS "occupancyStatus",
                 event_type AS "eventType",
                 confidence
          FROM room_occupancy_events
          WHERE room_id = $1 AND detected_at >= $2 AND detected_at < $3
          ORDER BY detected_at
        `,
        [roomId, bounds.startAt, bounds.endAt],
      );
      const camera = await t.oneOrNone(
        `
          SELECT connection_status AS "connectionStatus",
                 last_heartbeat AS "lastHeartbeat",
                 monitoring_enabled AS "monitoringEnabled",
                 device_type AS "deviceType"
          FROM room_devices
          WHERE room_id = $1 AND state = 1
          LIMIT 1
        `,
        [roomId],
      );
      const sightings = await t.any(
        `
          SELECT label,
                 category,
                 confidence,
                 sighting_type AS "sightingType",
                 person_present AS "personPresent",
                 detected_at AS "detectedAt"
          FROM room_object_sightings
          WHERE room_id = $1 AND detected_at >= $2 AND detected_at < $3
          ORDER BY detected_at
        `,
        [roomId, bounds.startAt, bounds.endAt],
      );
      return { ...bounds, prior, events, sightings, camera };
    });
  }

  roomEvents(roomId: string, from: Date, to: Date, conn: Conn = this.db) {
    return conn.any<{ detectedAt: Date; occupancyStatus: 'OCCUPIED' | 'VACANT'; confidence: number | null }>(
      `
        SELECT detected_at AS "detectedAt",
               occupancy_status AS "occupancyStatus",
               confidence
        FROM room_occupancy_events
        WHERE room_id = $1 AND detected_at >= $2 AND detected_at <= $3
        ORDER BY detected_at
      `,
      [roomId, from, to],
    );
  }

  cameraSnapshot(roomId: string, conn: Conn = this.db) {
    return conn.oneOrNone<{
      connectionStatus: string;
      lastHeartbeat: Date | null;
      monitoringEnabled: boolean;
      deviceType: string;
    }>(
      `
        SELECT connection_status AS "connectionStatus",
               last_heartbeat AS "lastHeartbeat",
               monitoring_enabled AS "monitoringEnabled",
               device_type AS "deviceType"
        FROM room_devices
        WHERE room_id = $1 AND state = 1
        LIMIT 1
      `,
      [roomId],
    );
  }

  lifecycleSummary(from: string, to: string) {
    return this.db.any(
      `
        SELECT COALESCE(occupancy_lifecycle, 'SCHEDULED') AS lifecycle,
               finish_reason AS "finishReason",
               count(*)::int AS count
        FROM room_bookings
        WHERE state = 1
          AND date BETWEEN $1::date AND $2::date
        GROUP BY 1, 2
        ORDER BY count DESC
      `,
      [from, to],
    );
  }

  latestLabels(roomId: string) {
    return this.db.any(
      `
        SELECT DISTINCT ON (label)
               label,
               category,
               confidence,
               sighting_type AS "sightingType",
               detected_at AS "detectedAt"
        FROM room_object_sightings
        WHERE room_id = $1
          AND detected_at >= now() - interval '6 hours'
        ORDER BY label, detected_at DESC
      `,
      [roomId],
    );
  }

  objectActivity() {
    return this.db.any(
      `
        SELECT r.id AS "roomId",
               r.building,
               r.room_number AS "roomNumber",
               s.label,
               s.category,
               min(s.detected_at) AS "firstSeen",
               max(s.detected_at) AS "lastSeen",
               (array_agg(s.sighting_type ORDER BY s.detected_at DESC))[1] AS "latestType"
        FROM room_object_sightings s
        JOIN rooms r ON r.id = s.room_id
        WHERE s.detected_at >= now() - interval '2 days'
        GROUP BY r.id, r.building, r.room_number, s.label, s.category
        ORDER BY max(s.detected_at) DESC
        LIMIT 40
      `,
    );
  }

  itemCatalog() {
    return this.db.any(
      `
        SELECT s.label,
               count(DISTINCT s.room_id)::int AS places,
               max(s.detected_at) AS "lastSeen",
               (array_agg(s.sighting_type ORDER BY s.detected_at DESC))[1] AS "latestType",
               (array_agg(r.building ORDER BY s.detected_at DESC))[1] AS building,
               (array_agg(r.room_number ORDER BY s.detected_at DESC))[1] AS "roomNumber"
        FROM room_object_sightings s
        JOIN rooms r ON r.id = s.room_id
        WHERE s.category = 'ITEM'
          AND s.detected_at >= now() - interval '7 days'
        GROUP BY s.label
        ORDER BY max(s.detected_at) DESC
      `,
    );
  }

  itemPlaces(label: string) {
    return this.db.any(
      `
        SELECT r.id AS "roomId",
               r.building,
               r.room_number AS "roomNumber",
               min(s.detected_at) AS "firstSeen",
               max(s.detected_at) AS "lastSeen",
               (array_agg(s.sighting_type ORDER BY s.detected_at DESC))[1] AS "latestType",
               max(s.confidence) AS "maxConfidence"
        FROM room_object_sightings s
        JOIN rooms r ON r.id = s.room_id
        WHERE s.category = 'ITEM'
          AND s.label = $1
          AND s.detected_at >= now() - interval '7 days'
        GROUP BY r.id, r.building, r.room_number
        ORDER BY max(s.detected_at) DESC
      `,
      [label],
    );
  }

  itemSightings(label: string) {
    return this.db.any(
      `
        SELECT s.detected_at AS "detectedAt",
               s.sighting_type AS "sightingType",
               s.confidence,
               r.building,
               r.room_number AS "roomNumber"
        FROM room_object_sightings s
        JOIN rooms r ON r.id = s.room_id
        WHERE s.category = 'ITEM'
          AND s.label = $1
          AND s.detected_at >= now() - interval '7 days'
        ORDER BY s.detected_at DESC
        LIMIT 12
      `,
      [label],
    );
  }
}

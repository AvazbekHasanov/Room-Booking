import { Inject, Injectable } from '@nestjs/common';
import { IDatabase, ITask } from 'pg-promise';
import { BlockingBooking } from './booking-rules';

type Conn = IDatabase<any> | ITask<any>;

export interface BookingRecord {
  id: string;
  roomId: string;
  userId: number;
  date: string;
  startHour: string;
  endHour: string;
  status: string;
  description: string | null;
  participantsCount: number | null;
  cancellationNote: string | null;
  rejectedNote: string | null;
  attachmentId: string | null;
  attachmentName: string | null;
  attachmentContentType: string | null;
  attachmentSize: number | null;
  createdAt: string | null;
  building: string;
  roomNumber: string;
  roomType: string;
  bookingType: string;
  bookingApproval: string | null;
  roomState: number;
  firstName: string;
  lastName: string;
  email: string;
  occupancyLifecycle: string;
  actualStartedAt: Date | string | null;
  actualFinishedAt: Date | string | null;
  finishReason: string | null;
  finishNote: string | null;
  finishDifferenceMinutes: number | null;
  actualDurationMinutes: number | null;
  confirmedVacantMinutes: number | null;
  lastPersonAt: Date | string | null;
  lastPersonConfidence: number | null;
}

@Injectable()
export class BookingsRepository {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  async list(
    filters: {
      userId?: number;
      status?: string;
      roomId?: string;
      dateFrom?: string;
      dateTo?: string;
      search?: string;
      occupancyLifecycle?: string;
      limit: number;
      offset: number;
    },
    conn: Conn = this.db,
  ) {
    const clauses = ['rb.state = 1'];
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (filters.userId) clauses.push(`rb.user_id = ${bind(filters.userId)}`);
    if (filters.status) {
      clauses.push(`rb.status = ${bind(filters.status)}::booking_statuses`);
    }
    if (filters.roomId) clauses.push(`rb.room_id = ${bind(filters.roomId)}::uuid`);
    if (filters.dateFrom) clauses.push(`rb.date >= ${bind(filters.dateFrom)}::date`);
    if (filters.dateTo) clauses.push(`rb.date <= ${bind(filters.dateTo)}::date`);
    if (filters.occupancyLifecycle) {
      clauses.push(`rb.occupancy_lifecycle = ${bind(filters.occupancyLifecycle)}`);
    }
    if (filters.search) {
      const term = `%${filters.search.replace(/[\\%_]/g, '\\$&')}%`;
      const p = bind(term);
      clauses.push(`(
        coalesce(rb.description, '') ILIKE ${p} ESCAPE '\\'
        OR r.building ILIKE ${p} ESCAPE '\\'
        OR r.room_number ILIKE ${p} ESCAPE '\\'
        OR au.first_name ILIKE ${p} ESCAPE '\\'
        OR au.last_name ILIKE ${p} ESCAPE '\\'
        OR au.username ILIKE ${p} ESCAPE '\\'
      )`);
    }
    const where = clauses.join(' AND ');
    const total = await conn.one<{ count: number }>(
      `
        SELECT count(*)::int AS count
        FROM room_bookings rb
        JOIN rooms r ON r.id = rb.room_id
        JOIN auth_users au ON au.id = rb.user_id
        WHERE ${where}
      `,
      values,
    );
    const rows = await conn.any(
      `
        SELECT ${this.columns()}
        FROM room_bookings rb
        JOIN rooms r ON r.id = rb.room_id
        JOIN auth_users au ON au.id = rb.user_id
        LEFT JOIN attachments att ON att.id = rb.attachments_file_id AND att.state = 1
        ${this.personJoin()}
        WHERE ${where}
        ORDER BY rb.date DESC, rb.start_hour DESC, rb.created_at DESC
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}
      `,
      [...values, filters.limit, filters.offset],
    );
    return { total: total.count, items: rows.map((row) => this.map(row)) };
  }

  async findById(id: string, conn: Conn = this.db) {
    const row = await conn.oneOrNone(
      `
        SELECT ${this.columns()}
        FROM room_bookings rb
        JOIN rooms r ON r.id = rb.room_id
        JOIN auth_users au ON au.id = rb.user_id
        LEFT JOIN attachments att ON att.id = rb.attachments_file_id AND att.state = 1
        ${this.personJoin()}
        WHERE rb.id = $1 AND rb.state = 1
      `,
      [id],
    );
    return row ? this.map(row) : null;
  }

  async lockBooking(id: string, conn: Conn) {
    return conn.oneOrNone<{
      id: string;
      userId: string | number;
      roomId: string;
      status: string;
      state: number;
      date: string;
      startHour: string;
      endHour: string;
      participantsCount: number | null;
    }>(
      `
        SELECT id,
               user_id AS "userId",
               room_id AS "roomId",
               status,
               state,
               to_char(date, 'YYYY-MM-DD') AS date,
               to_char(start_hour, 'HH24:MI') AS "startHour",
               to_char(end_hour, 'HH24:MI') AS "endHour",
               participants_count AS "participantsCount"
        FROM room_bookings
        WHERE id = $1
        FOR UPDATE
      `,
      [id],
    );
  }

  async blocking(
    roomId: string,
    date: string,
    excludeId: string | null,
    conn: Conn,
  ): Promise<BlockingBooking[]> {
    const rows = await conn.any<{
      startHour: string;
      endHour: string;
      status: string;
      participantsCount: number | null;
      released: boolean;
    }>(
      `
        SELECT to_char(start_hour, 'HH24:MI') AS "startHour",
               to_char(
                 CASE
                   WHEN actual_finished_at IS NULL THEN end_hour
                   ELSE LEAST(
                     end_hour,
                     (actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time
                   )
                 END,
                 'HH24:MI'
               ) AS "endHour",
               status,
               participants_count AS "participantsCount",
               (actual_finished_at IS NOT NULL) AS released
        FROM room_bookings
        WHERE room_id = $1
          AND date = $2::date
          AND state = 1
          AND status IN ('UNDER_REVIEW', 'APPROVED')
          AND ($3::uuid IS NULL OR id <> $3::uuid)
          AND (
            actual_finished_at IS NULL
            OR (actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time > start_hour
          )
      `,
      [roomId, date, excludeId],
    );
    return rows.map((row) => ({
      startHour: row.startHour,
      endHour: row.endHour,
      status: row.status,
      participantsCount:
        row.participantsCount == null ? null : Number(row.participantsCount),
      released: row.released,
    }));
  }

  async isPastStart(date: string, startHour: string, conn: Conn) {
    const row = await conn.one<{ past: boolean }>(
      `
        SELECT (
          ($1::date + $2::time) AT TIME ZONE current_setting('TIMEZONE') < now() - interval '1 minute'
        ) AS past
      `,
      [date, startHour],
    );
    return row.past;
  }

  async insert(
    input: {
      actorId: number;
      roomId: string;
      userId: number;
      date: string;
      startHour: string;
      endHour: string;
      status: string;
      description: string;
      participantsCount: number;
      attachmentId: string | null;
    },
    conn: Conn,
  ) {
    const row = await conn.one<{ id: string }>(
      `
        INSERT INTO room_bookings (
          created_at, created_by, state, room_id, user_id, date, start_hour, end_hour,
          status, description, participants_count, attachments_file_id
        ) VALUES (
          now(), $1, 1, $2, $3, $4::date, $5::time, $6::time,
          $7::booking_statuses, $8, $9, $10
        )
        RETURNING id
      `,
      [
        input.actorId,
        input.roomId,
        input.userId,
        input.date,
        input.startHour,
        input.endHour,
        input.status,
        input.description,
        input.participantsCount,
        input.attachmentId,
      ],
    );
    return row.id;
  }

  async approve(id: string, actorId: number, conn: Conn) {
    return conn.oneOrNone(
      `
        UPDATE room_bookings
        SET status = 'APPROVED'::booking_statuses,
            updated_at = now(),
            updated_by = $2
        WHERE id = $1 AND state = 1 AND status = 'UNDER_REVIEW'
        RETURNING id
      `,
      [id, actorId],
    );
  }

  async reject(id: string, actorId: number, note: string, conn: Conn) {
    return conn.oneOrNone(
      `
        UPDATE room_bookings
        SET status = 'REJECTED'::booking_statuses,
            rejected_note = $3,
            updated_at = now(),
            updated_by = $2
        WHERE id = $1 AND state = 1 AND status = 'UNDER_REVIEW'
        RETURNING id
      `,
      [id, actorId, note],
    );
  }

  async cancel(id: string, actorId: number, note: string | null, conn: Conn) {
    return conn.oneOrNone(
      `
        UPDATE room_bookings
        SET status = 'CANCELED'::booking_statuses,
            cancellation_note = $3,
            finish_reason = 'ADMIN_MANUAL_CANCELLATION',
            finish_note = $3,
            occupancy_lifecycle = 'CANCELED',
            actual_finished_at = CASE
              WHEN (date + start_hour) AT TIME ZONE current_setting('TIMEZONE') <= now()
                THEN now()
              ELSE actual_finished_at
            END,
            finish_difference_minutes = CASE
              WHEN (date + start_hour) AT TIME ZONE current_setting('TIMEZONE') <= now()
                THEN ROUND(EXTRACT(EPOCH FROM (
                  now() - ((date + end_hour) AT TIME ZONE current_setting('TIMEZONE'))
                )) / 60)::int
              ELSE finish_difference_minutes
            END,
            updated_at = now(),
            updated_by = $2
        WHERE id = $1
          AND state = 1
          AND status IN ('UNDER_REVIEW', 'APPROVED')
        RETURNING id
      `,
      [id, actorId, note],
    );
  }

  async attachmentPath(id: string) {
    return this.db.oneOrNone<{
      pathFile: string;
      originalName: string | null;
      contentType: string | null;
    }>(
      `
        SELECT path_file AS "pathFile",
               original_name AS "originalName",
               content_type AS "contentType"
        FROM attachments
        WHERE id = $1 AND state = 1
      `,
      [id],
    );
  }

  private columns() {
    return `
      rb.id,
      rb.room_id AS "roomId",
      rb.user_id AS "userId",
      to_char(rb.date, 'YYYY-MM-DD') AS date,
      to_char(rb.start_hour, 'HH24:MI') AS "startHour",
      to_char(rb.end_hour, 'HH24:MI') AS "endHour",
      rb.status,
      rb.description,
      rb.participants_count AS "participantsCount",
      rb.cancellation_note AS "cancellationNote",
      rb.rejected_note AS "rejectedNote",
      rb.attachments_file_id AS "attachmentId",
      att.original_name AS "attachmentName",
      att.content_type AS "attachmentContentType",
      att.size AS "attachmentSize",
      to_char(rb.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt",
      r.building,
      r.room_number AS "roomNumber",
      r.room_type AS "roomType",
      r.booking_type AS "bookingType",
      r.booking_approval AS "bookingApproval",
      r.state AS "roomState",
      au.first_name AS "firstName",
      au.last_name AS "lastName",
      au.username AS email,
      rb.occupancy_lifecycle AS "occupancyLifecycle",
      rb.actual_started_at AS "actualStartedAt",
      rb.actual_finished_at AS "actualFinishedAt",
      rb.finish_reason AS "finishReason",
      rb.finish_note AS "finishNote",
      rb.finish_difference_minutes AS "finishDifferenceMinutes",
      rb.actual_duration_minutes AS "actualDurationMinutes",
      rb.confirmed_vacant_minutes AS "confirmedVacantMinutes",
      person."lastPersonAt",
      person."lastPersonConfidence"
    `;
  }

  private personJoin() {
    return `
      LEFT JOIN LATERAL (
        SELECT e.detected_at AS "lastPersonAt",
               e.confidence AS "lastPersonConfidence"
        FROM room_occupancy_events e
        WHERE e.room_id = rb.room_id
          AND e.occupancy_status = 'OCCUPIED'
          AND e.detected_at >= (rb.date + rb.start_hour) AT TIME ZONE current_setting('TIMEZONE')
            - ((SELECT early_arrival_minutes FROM occupancy_settings WHERE id = 1) || ' minutes')::interval
          AND e.detected_at < COALESCE(
            rb.actual_finished_at,
            (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE')
          )
        ORDER BY e.detected_at DESC
        LIMIT 1
      ) person ON true
    `;
  }

  private map(row: any): BookingRecord {
    return {
      id: row.id,
      roomId: row.roomId,
      userId: Number(row.userId),
      date: row.date,
      startHour: row.startHour,
      endHour: row.endHour,
      status: row.status,
      description: row.description ?? null,
      participantsCount:
        row.participantsCount === null || row.participantsCount === undefined
          ? null
          : Number(row.participantsCount),
      cancellationNote: row.cancellationNote ?? null,
      rejectedNote: row.rejectedNote ?? null,
      attachmentId: row.attachmentId ?? null,
      attachmentName: row.attachmentName ?? null,
      attachmentContentType: row.attachmentContentType ?? null,
      attachmentSize:
        row.attachmentSize === null || row.attachmentSize === undefined
          ? null
          : Number(row.attachmentSize),
      createdAt: row.createdAt ?? null,
      building: row.building ?? '',
      roomNumber: row.roomNumber ?? '',
      roomType: row.roomType,
      bookingType: row.bookingType,
      bookingApproval: row.bookingApproval ?? null,
      roomState: Number(row.roomState),
      firstName: row.firstName ?? '',
      lastName: row.lastName ?? '',
      email: row.email,
      occupancyLifecycle: row.occupancyLifecycle ?? 'SCHEDULED',
      actualStartedAt: row.actualStartedAt ?? null,
      actualFinishedAt: row.actualFinishedAt ?? null,
      finishReason: row.finishReason ?? null,
      finishNote: row.finishNote ?? null,
      finishDifferenceMinutes:
        row.finishDifferenceMinutes == null ? null : Number(row.finishDifferenceMinutes),
      actualDurationMinutes:
        row.actualDurationMinutes == null ? null : Number(row.actualDurationMinutes),
      confirmedVacantMinutes:
        row.confirmedVacantMinutes == null ? null : Number(row.confirmedVacantMinutes),
      lastPersonAt: row.lastPersonAt ?? null,
      lastPersonConfidence:
        row.lastPersonConfidence == null ? null : Number(row.lastPersonConfidence),
    };
  }

  unfinishedApproved(conn: Conn = this.db) {
    return conn.any<{
      id: string;
      roomId: string;
      lifecycle: string;
      startAt: Date;
      endAt: Date;
    }>(
      `
        SELECT rb.id,
               rb.room_id AS "roomId",
               rb.occupancy_lifecycle AS lifecycle,
               (rb.date + rb.start_hour) AT TIME ZONE current_setting('TIMEZONE') AS "startAt",
               (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE') AS "endAt"
        FROM room_bookings rb
        WHERE rb.state = 1
          AND rb.status = 'APPROVED'
          AND rb.actual_finished_at IS NULL
          AND rb.date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE
          AND (rb.date + rb.start_hour) AT TIME ZONE current_setting('TIMEZONE') <= now()
      `,
    );
  }

  overlappingApproved(roomId: string, date: string, startHour: string, endHour: string, conn: Conn) {
    return conn.any<{ id: string; roomId: string; startAt: Date; endAt: Date }>(
      `
        SELECT id,
               room_id AS "roomId",
               (date + start_hour) AT TIME ZONE current_setting('TIMEZONE') AS "startAt",
               (date + end_hour) AT TIME ZONE current_setting('TIMEZONE') AS "endAt"
        FROM room_bookings
        WHERE room_id = $1
          AND date = $2::date
          AND state = 1
          AND status = 'APPROVED'
          AND actual_finished_at IS NULL
          AND start_hour < $4::time
          AND end_hour > $3::time
        FOR UPDATE
      `,
      [roomId, date, startHour, endHour],
    );
  }

  async markObserved(
    input: {
      id: string;
      lifecycle: string;
      vacantSince: Date | null;
      confirmedVacantMinutes: number | null;
      actualStartedAt: Date | null;
    },
    conn: Conn,
  ) {
    await conn.none(
      `
        UPDATE room_bookings
        SET occupancy_lifecycle = $2,
            vacant_since = $3,
            confirmed_vacant_minutes = $4,
            actual_started_at = $5
        WHERE id = $1 AND actual_finished_at IS NULL AND state = 1
      `,
      [
        input.id,
        input.lifecycle,
        input.vacantSince,
        input.confirmedVacantMinutes,
        input.actualStartedAt,
      ],
    );
  }

  async finish(
    input: {
      id: string;
      actorId: number | null;
      reason: string;
      note: string | null;
      at: Date;
      lifecycle: string;
    },
    conn: Conn,
  ) {
    return conn.oneOrNone(
      `
        UPDATE room_bookings
        SET actual_finished_at = $3,
            finish_reason = $4,
            finish_note = $5,
            occupancy_lifecycle = $6,
            vacant_since = NULL,
            finish_difference_minutes = ROUND(EXTRACT(EPOCH FROM (
              $3::timestamptz - ((date + end_hour) AT TIME ZONE current_setting('TIMEZONE'))
            )) / 60)::int,
            actual_duration_minutes = CASE
              WHEN COALESCE(actual_started_at, $7::timestamptz) IS NULL THEN NULL
              ELSE GREATEST(0, ROUND(EXTRACT(EPOCH FROM (
                $3::timestamptz - COALESCE(actual_started_at, $7::timestamptz)
              )) / 60)::int)
            END,
            updated_at = now(),
            updated_by = $2
        WHERE id = $1
          AND state = 1
          AND status = 'APPROVED'
          AND actual_finished_at IS NULL
        RETURNING id
      `,
      [input.id, input.actorId, input.at, input.reason, input.note, input.lifecycle, null],
    );
  }
}

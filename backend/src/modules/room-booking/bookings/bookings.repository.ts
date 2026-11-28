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
    }>(
      `
        SELECT id,
               user_id AS "userId",
               room_id AS "roomId",
               status,
               state,
               to_char(date, 'YYYY-MM-DD') AS date,
               to_char(start_hour, 'HH24:MI') AS "startHour",
               to_char(end_hour, 'HH24:MI') AS "endHour"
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
    }>(
      `
        SELECT to_char(start_hour, 'HH24:MI') AS "startHour",
               to_char(end_hour, 'HH24:MI') AS "endHour",
               status
        FROM room_bookings
        WHERE room_id = $1
          AND date = $2::date
          AND state = 1
          AND status IN ('UNDER_REVIEW', 'APPROVED')
          AND ($3::uuid IS NULL OR id <> $3::uuid)
      `,
      [roomId, date, excludeId],
    );
    return rows;
  }

  async isPastStart(date: string, startHour: string, conn: Conn) {
    const row = await conn.one<{ past: boolean }>(
      `
        SELECT (
          $1::date < CURRENT_DATE
          OR ($1::date = CURRENT_DATE AND $2::time <= LOCALTIME)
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
      au.username AS email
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
    };
  }
}

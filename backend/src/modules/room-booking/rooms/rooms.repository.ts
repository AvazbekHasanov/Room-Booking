import { Inject, Injectable } from '@nestjs/common';
import { IDatabase, ITask } from 'pg-promise';

type Conn = IDatabase<any> | ITask<any>;

export interface RoomRow {
  id: string;
  building: string | null;
  roomNumber: string | null;
  roomType: string;
  bookingType: string;
  capacity: number;
  description: string | null;
  bookingApproval: string | null;
  state: number;
  createdAt: string | null;
  updatedAt: string | null;
}

@Injectable()
export class RoomsRepository {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  async list(filters: {
    search?: string;
    building?: string;
    roomType?: string;
    bookingType?: string;
    includeInactive: boolean;
    limit: number;
    offset: number;
  }) {
    const { where, values } = this.filters(filters);
    const total = await this.db.one<{ count: number }>(
      `SELECT count(*)::int AS count FROM rooms r WHERE ${where}`,
      values,
    );
    const items = await this.db.any<RoomRow>(
      `
        SELECT ${this.columns()}
        FROM rooms r
        WHERE ${where}
        ORDER BY r.building NULLS LAST, r.room_number NULLS LAST
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}
      `,
      [...values, filters.limit, filters.offset],
    );
    return { total: total.count, items: items.map((row) => this.map(row)) };
  }

  async meta(includeInactive: boolean) {
    const buildings = await this.db.any<{ building: string }>(
      `
        SELECT DISTINCT building
        FROM rooms
        WHERE building IS NOT NULL
          AND btrim(building) <> ''
          AND ($1::boolean OR state = 1)
        ORDER BY building
      `,
      [includeInactive],
    );
    return buildings.map((row) => row.building);
  }

  async findById(id: string, conn: Conn = this.db) {
    const row = await conn.oneOrNone<RoomRow>(
      `SELECT ${this.columns()} FROM rooms r WHERE r.id = $1`,
      [id],
    );
    return row ? this.map(row) : null;
  }

  async lockById(id: string, conn: Conn) {
    const row = await conn.oneOrNone(
      `
        SELECT id,
               state,
               booking_type AS "bookingType",
               booking_approval AS "bookingApproval",
               capacity,
               building,
               room_number AS "roomNumber"
        FROM rooms
        WHERE id = $1
        FOR UPDATE
      `,
      [id],
    );
    if (!row) return null;
    return {
      id: row.id as string,
      state: Number(row.state),
      bookingType: row.bookingType as string,
      bookingApproval: (row.bookingApproval as string | null) ?? null,
      capacity: Number(row.capacity),
      building: row.building as string | null,
      roomNumber: row.roomNumber as string | null,
    };
  }

  async findDuplicate(
    building: string,
    roomNumber: string,
    excludeId: string | null,
    conn: Conn = this.db,
  ) {
    return conn.oneOrNone<{ id: string }>(
      `
        SELECT id
        FROM rooms
        WHERE state = 1
          AND lower(building) = lower($1)
          AND lower(room_number) = lower($2)
          AND ($3::uuid IS NULL OR id <> $3::uuid)
        LIMIT 1
      `,
      [building, roomNumber, excludeId],
    );
  }

  async insert(
    input: {
      building: string;
      roomNumber: string;
      roomType: string;
      bookingType: string;
      capacity: number;
      description: string | null;
      bookingApproval: string;
      actorId: number;
    },
    conn: Conn = this.db,
  ) {
    const row = await conn.one<{ id: string }>(
      `
        INSERT INTO rooms (
          created_at, created_by, state, building, room_number, room_type,
          booking_type, capacity, description, booking_approval
        ) VALUES (
          now(), $1, 1, $2, $3, $4::room_types, $5::booking_types, $6, $7, $8::booking_approval_types
        )
        RETURNING id
      `,
      [
        input.actorId,
        input.building,
        input.roomNumber,
        input.roomType,
        input.bookingType,
        input.capacity,
        input.description,
        input.bookingApproval,
      ],
    );
    return row.id;
  }

  async update(
    id: string,
    input: {
      building: string;
      roomNumber: string;
      roomType: string;
      bookingType: string;
      capacity: number;
      description: string | null;
      bookingApproval: string;
      state: number;
      actorId: number;
    },
    conn: Conn = this.db,
  ) {
    await conn.none(
      `
        UPDATE rooms
        SET building = $2,
            room_number = $3,
            room_type = $4::room_types,
            booking_type = $5::booking_types,
            capacity = $6,
            description = $7,
            booking_approval = $8::booking_approval_types,
            state = $9,
            updated_at = now(),
            updated_by = $10
        WHERE id = $1
      `,
      [
        id,
        input.building,
        input.roomNumber,
        input.roomType,
        input.bookingType,
        input.capacity,
        input.description,
        input.bookingApproval,
        input.state,
        input.actorId,
      ],
    );
  }

  async timetable(filters: {
    date: string;
    search?: string;
    building?: string;
    roomType?: string;
    bookingType?: string;
    roomId?: string;
    limit: number;
    offset: number;
  }) {
    const { where, values } = this.filters({
      search: filters.search,
      building: filters.building,
      roomType: filters.roomType,
      bookingType: filters.bookingType,
      includeInactive: false,
    });
    const queryValues = [...values];
    let roomWhere = where;
    if (filters.roomId) {
      queryValues.push(filters.roomId);
      roomWhere += ` AND r.id = $${queryValues.length}`;
    }
    const total = await this.db.one<{ count: number }>(
      `SELECT count(*)::int AS count FROM rooms r WHERE ${roomWhere}`,
      queryValues,
    );
    const rooms = await this.db.any<RoomRow>(
      `
        SELECT ${this.columns()}
        FROM rooms r
        WHERE ${roomWhere}
        ORDER BY r.building NULLS LAST, r.room_number NULLS LAST
        LIMIT $${queryValues.length + 1} OFFSET $${queryValues.length + 2}
      `,
      [...queryValues, filters.limit, filters.offset],
    );
    if (rooms.length === 0) return { total: total.count, rows: [] };
    const bookings = await this.db.any(
      `
        SELECT rb.id,
               rb.room_id AS "roomId",
               rb.user_id AS "userId",
               to_char(rb.start_hour, 'HH24:MI') AS "startHour",
               to_char(
                 CASE
                   WHEN rb.actual_finished_at IS NULL THEN rb.end_hour
                   ELSE LEAST(
                     rb.end_hour,
                     (rb.actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time
                   )
                 END,
                 'HH24:MI'
               ) AS "endHour",
               rb.status,
               rb.description,
               rb.participants_count AS "participantsCount",
               rb.occupancy_lifecycle AS "occupancyLifecycle",
               (rb.actual_finished_at IS NOT NULL) AS released,
               au.first_name AS "firstName",
               au.last_name AS "lastName"
        FROM room_bookings rb
        JOIN auth_users au ON au.id = rb.user_id
        WHERE rb.state = 1
          AND rb.date = $1::date
          AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
          AND rb.room_id = ANY($2::uuid[])
          AND (
            rb.actual_finished_at IS NULL
            OR (rb.actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time > rb.start_hour
          )
        ORDER BY rb.start_hour
      `,
      [filters.date, rooms.map((room) => room.id)],
    );
    return {
      total: total.count,
      rows: rooms.map((room) => ({
      room: this.map(room),
      bookings: bookings
        .filter((booking) => booking.roomId === room.id)
        .map((booking) => ({
          id: booking.id as string,
          userId: Number(booking.userId),
          startHour: booking.startHour as string,
          endHour: booking.endHour as string,
          status: booking.status as string,
          description: (booking.description as string | null) ?? null,
          participantsCount:
            booking.participantsCount === null
              ? null
              : Number(booking.participantsCount),
          occupancyLifecycle: (booking.occupancyLifecycle as string | null) ?? null,
          released: Boolean(booking.released),
          firstName: (booking.firstName as string | null) ?? '',
          lastName: (booking.lastName as string | null) ?? '',
        })),
      })),
    };
  }

  assistantBoard() {
    return this.db.any(
      `
        SELECT r.id,
               r.building,
               r.room_number AS "roomNumber",
               r.room_type AS "roomType",
               r.booking_type AS "bookingType",
               r.capacity,
               r.booking_approval AS "bookingApproval",
               r.description,
               d.device_type AS "deviceType",
               d.connection_status AS "connectionStatus",
               d.last_heartbeat AS "lastHeartbeat",
               d.monitoring_enabled AS "monitoringEnabled",
               latest.occupancy_status AS "occupancyStatus",
               latest.detected_at AS "detectedAt",
               latest.confidence,
               active.id AS "bookingId",
               to_char(active.start_hour, 'HH24:MI') AS "bookingStart",
               to_char(active.end_hour, 'HH24:MI') AS "bookingEnd",
               active.occupancy_lifecycle AS "lifecycle",
               active.confirmed_vacant_minutes AS "vacantMinutes",
               to_char(upcoming.start_hour, 'HH24:MI') AS "nextStart",
               to_char(upcoming.end_hour, 'HH24:MI') AS "nextEnd",
               recent.ended_at AS "recentEndedAt"
        FROM rooms r
        LEFT JOIN room_devices d ON d.room_id = r.id AND d.state = 1
        LEFT JOIN LATERAL (
          SELECT occupancy_status, detected_at, confidence
          FROM room_occupancy_events e
          WHERE e.room_id = r.id
          ORDER BY e.detected_at DESC
          LIMIT 1
        ) latest ON true
        LEFT JOIN LATERAL (
          SELECT id, start_hour, end_hour, occupancy_lifecycle, confirmed_vacant_minutes
          FROM room_bookings rb
          WHERE rb.room_id = r.id
            AND rb.state = 1
            AND rb.date = CURRENT_DATE
            AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
            AND (rb.date + rb.start_hour) AT TIME ZONE current_setting('TIMEZONE') <= now()
            AND (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE') > now()
            AND (rb.actual_finished_at IS NULL OR rb.actual_finished_at > now())
          ORDER BY rb.start_hour
          LIMIT 1
        ) active ON true
        LEFT JOIN LATERAL (
          SELECT start_hour, end_hour
          FROM room_bookings rb
          WHERE rb.room_id = r.id
            AND rb.state = 1
            AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
            AND (rb.date + rb.start_hour) AT TIME ZONE current_setting('TIMEZONE') > now()
            AND (rb.actual_finished_at IS NULL OR rb.actual_finished_at > now())
          ORDER BY rb.date, rb.start_hour
          LIMIT 1
        ) upcoming ON true
        LEFT JOIN LATERAL (
          SELECT (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE') AS ended_at
          FROM room_bookings rb
          WHERE rb.room_id = r.id
            AND rb.state = 1
            AND rb.status = 'APPROVED'
            AND (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE') <= now()
            AND (rb.date + rb.end_hour) AT TIME ZONE current_setting('TIMEZONE') > now() - interval '3 hours'
          ORDER BY rb.date DESC, rb.end_hour DESC
          LIMIT 1
        ) recent ON true
        WHERE r.state = 1
        ORDER BY r.building NULLS LAST, r.room_number NULLS LAST
      `,
    );
  }

  dayReservations(date: string) {
    return this.db.any(
      `
        SELECT rb.room_id AS "roomId",
               to_char(rb.start_hour, 'HH24:MI') AS "startHour",
               to_char(
                 CASE
                   WHEN rb.actual_finished_at IS NULL THEN rb.end_hour
                   ELSE LEAST(
                     rb.end_hour,
                     (rb.actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time
                   )
                 END,
                 'HH24:MI'
               ) AS "endHour",
               rb.status,
               rb.participants_count AS "participantsCount",
               rb.occupancy_lifecycle AS "occupancyLifecycle"
        FROM room_bookings rb
        WHERE rb.state = 1
          AND rb.date = $1::date
          AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
          AND (
            rb.actual_finished_at IS NULL
            OR (rb.actual_finished_at AT TIME ZONE current_setting('TIMEZONE'))::time > rb.start_hour
          )
        ORDER BY rb.start_hour
      `,
      [date],
    );
  }

  private filters(filters: {
    search?: string;
    building?: string;
    roomType?: string;
    bookingType?: string;
    includeInactive: boolean;
  }) {
    const clauses = ['1 = 1'];
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (!filters.includeInactive) clauses.push('r.state = 1');
    if (filters.building) clauses.push(`r.building = ${bind(filters.building)}`);
    if (filters.roomType) {
      clauses.push(`r.room_type = ${bind(filters.roomType)}::room_types`);
    }
    if (filters.bookingType) {
      clauses.push(`r.booking_type = ${bind(filters.bookingType)}::booking_types`);
    }
    if (filters.search) {
      const term = `%${filters.search.replace(/[\\%_]/g, '\\$&')}%`;
      const p = bind(term);
      clauses.push(`(
        r.building ILIKE ${p} ESCAPE '\\'
        OR r.room_number ILIKE ${p} ESCAPE '\\'
        OR coalesce(r.description, '') ILIKE ${p} ESCAPE '\\'
      )`);
    }
    return { where: clauses.join(' AND '), values };
  }

  private columns() {
    return `
      r.id,
      r.building,
      r.room_number AS "roomNumber",
      r.room_type AS "roomType",
      r.booking_type AS "bookingType",
      r.capacity,
      r.description,
      r.booking_approval AS "bookingApproval",
      r.state,
      to_char(r.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt",
      to_char(r.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "updatedAt"
    `;
  }

  private map(row: RoomRow) {
    return {
      ...row,
      state: Number(row.state),
      capacity: Number(row.capacity),
      building: row.building ?? '',
      roomNumber: row.roomNumber ?? '',
    };
  }
}

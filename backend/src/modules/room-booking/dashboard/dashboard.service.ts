import { Inject, Injectable } from '@nestjs/common';
import { IDatabase } from 'pg-promise';
import { AuthUser, hasPermission, RoomPermission } from '../permissions';

@Injectable()
export class DashboardService {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  async summary(user: AuthUser) {
    const canSeePending = hasPermission(
      user,
      RoomPermission.BOOKING_APPROVE,
      RoomPermission.BOOKING_REJECT,
      RoomPermission.BOOKING_MANAGE,
    );

    const upcoming = await this.db.one<{ count: number }>(
      `
        SELECT count(*)::int AS count
        FROM room_bookings
        WHERE state = 1
          AND user_id = $1
          AND status = 'APPROVED'
          AND (
            date > CURRENT_DATE
            OR (date = CURRENT_DATE AND end_hour > LOCALTIME)
          )
      `,
      [user.id],
    );

    const rooms = await this.db.one<{
          totalRooms: number;
          availableRoomsToday: number;
          occupiedRoomsToday: number;
        }>(
          `
            SELECT
              count(*) FILTER (WHERE r.state = 1)::int AS "totalRooms",
              count(*) FILTER (
                WHERE r.state = 1
                  AND NOT EXISTS (
                    SELECT 1
                    FROM room_bookings rb
                    WHERE rb.room_id = r.id
                      AND rb.state = 1
                      AND rb.date = CURRENT_DATE
                      AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
                  )
              )::int AS "availableRoomsToday",
              count(*) FILTER (
                WHERE r.state = 1
                  AND EXISTS (
                    SELECT 1
                    FROM room_bookings rb
                    WHERE rb.room_id = r.id
                      AND rb.state = 1
                      AND rb.date = CURRENT_DATE
                      AND rb.status IN ('UNDER_REVIEW', 'APPROVED')
                  )
              )::int AS "occupiedRoomsToday"
            FROM rooms r
          `,
        );

    const pending = canSeePending
      ? await this.db.one<{ count: number }>(
          `
            SELECT count(*)::int AS count
            FROM room_bookings
            WHERE state = 1 AND status = 'UNDER_REVIEW'
          `,
        )
      : null;

    return {
      totalRooms: rooms?.totalRooms ?? null,
      availableRoomsToday: rooms?.availableRoomsToday ?? null,
      occupiedRoomsToday: rooms?.occupiedRoomsToday ?? null,
      myUpcomingBookings: upcoming.count,
      pendingApprovals: pending?.count ?? null,
    };
  }
}

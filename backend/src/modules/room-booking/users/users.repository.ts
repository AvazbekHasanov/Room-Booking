import { Inject, Injectable } from '@nestjs/common';
import { IDatabase, ITask } from 'pg-promise';

type Conn = IDatabase<any> | ITask<any>;

@Injectable()
export class UsersRepository {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  private permissionSelect() {
    return `
      COALESCE(
        (
          SELECT json_agg(
            json_build_object('id', sp.id, 'code', sp.code, 'name', sp.name1)
            ORDER BY sp.code
          )
          FROM auth_user_permissions aup
          JOIN system_permissions sp
            ON sp.id = aup.permission_id
           AND sp.state = 1
          WHERE aup.user_id = au.id
            AND aup.state = 1
        ),
        '[]'::json
      )
    `;
  }

  async list(filters: {
    search?: string;
    state?: number;
    limit: number;
    offset: number;
  }) {
    const clauses = ['1 = 1'];
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };

    if (filters.search) {
      const term = `%${filters.search.replace(/[\\%_]/g, '\\$&')}%`;
      const p = bind(term);
      clauses.push(`(
        au.first_name ILIKE ${p} ESCAPE '\\'
        OR au.last_name ILIKE ${p} ESCAPE '\\'
        OR au.username ILIKE ${p} ESCAPE '\\'
        OR (coalesce(au.first_name, '') || ' ' || coalesce(au.last_name, '')) ILIKE ${p} ESCAPE '\\'
      )`);
    }
    if (filters.state === 0 || filters.state === 1) {
      clauses.push(`au.state = ${bind(filters.state)}`);
    }

    const where = clauses.join(' AND ');
    const total = await this.db.one<{ count: number }>(
      `SELECT count(*)::int AS count FROM auth_users au WHERE ${where}`,
      values,
    );
    const limit = bind(filters.limit);
    const offset = bind(filters.offset);
    const items = await this.db.any(
      `
        SELECT au.id,
               au.first_name AS "firstName",
               au.last_name AS "lastName",
               au.username AS email,
               au.user_type AS "userType",
               au.state,
               to_char(au.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt",
               ${this.permissionSelect()} AS permissions
        FROM auth_users au
        WHERE ${where}
        ORDER BY au.last_name NULLS LAST, au.first_name NULLS LAST, au.id
        LIMIT ${limit} OFFSET ${offset}
      `,
      values,
    );
    return {
      total: total.count,
      items: items.map((row) => this.mapUser(row)),
    };
  }

  async findById(id: number) {
    const row = await this.db.oneOrNone(
      `
        SELECT au.id,
               au.first_name AS "firstName",
               au.last_name AS "lastName",
               au.username AS email,
               au.user_type AS "userType",
               au.state,
               to_char(au.created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS "createdAt",
               ${this.permissionSelect()} AS permissions
        FROM auth_users au
        WHERE au.id = $1
      `,
      [id],
    );
    return row ? this.mapUser(row) : null;
  }

  async updateState(id: number, state: number, actorId: number, conn: Conn = this.db) {
    return conn.oneOrNone(
      `
        UPDATE auth_users
        SET state = $2, updated_at = now(), updated_by = $3
        WHERE id = $1
        RETURNING id, state, user_type AS "userType"
      `,
      [id, state, actorId],
    );
  }

  async countOtherActiveAdmins(id: number, conn: Conn = this.db) {
    const row = await conn.one<{ count: number }>(
      `
        SELECT count(*)::int AS count
        FROM auth_users
        WHERE user_type = 'ADMIN' AND state = 1 AND id <> $1
      `,
      [id],
    );
    return row.count;
  }

  async listPermissionCatalog() {
    return this.db.any(
      `
        SELECT id, code, name1 AS name
        FROM system_permissions
        WHERE state = 1
          AND code = ANY($1::varchar[])
        ORDER BY code
      `,
      [
        [
          'ROOM_VIEW',
          'ROOM_CREATE',
          'ROOM_UPDATE',
          'ROOM_DELETE',
          'BOOKING_CREATE',
          'BOOKING_VIEW',
          'BOOKING_APPROVE',
          'BOOKING_REJECT',
          'BOOKING_MANAGE',
          'USER_MANAGE',
        ],
      ],
    );
  }

  async findPermission(id: string) {
    return this.db.oneOrNone<{ id: string; code: string; name: string }>(
      `
        SELECT id, code, name1 AS name
        FROM system_permissions
        WHERE id = $1 AND state = 1
      `,
      [id],
    );
  }

  async assignPermission(
    userId: number,
    permissionId: string,
    actorId: number,
    conn: Conn = this.db,
  ) {
    const existing = await conn.oneOrNone<{ id: string; state: number }>(
      `
        SELECT id, state
        FROM auth_user_permissions
        WHERE user_id = $1 AND permission_id = $2
        ORDER BY state DESC, created_at DESC
        LIMIT 1
        FOR UPDATE
      `,
      [userId, permissionId],
    );
    if (existing?.state === 1) return existing.id;
    if (existing) {
      await conn.none(
        `
          UPDATE auth_user_permissions
          SET state = 1, updated_at = now(), updated_by = $2
          WHERE id = $1
        `,
        [existing.id, actorId],
      );
      return existing.id;
    }
    const inserted = await conn.one<{ id: string }>(
      `
        INSERT INTO auth_user_permissions (
          created_at, created_by, state, org_id, user_id, permission_id
        ) VALUES (now(), $1, 1, 1, $2, $3)
        RETURNING id
      `,
      [actorId, userId, permissionId],
    );
    return inserted.id;
  }

  async removePermission(userId: number, permissionId: string, actorId: number) {
    return this.db.oneOrNone(
      `
        UPDATE auth_user_permissions
        SET state = 0, updated_at = now(), updated_by = $3
        WHERE user_id = $1 AND permission_id = $2 AND state = 1
        RETURNING id
      `,
      [userId, permissionId, actorId],
    );
  }

  private mapUser(row: any) {
    return {
      id: Number(row.id),
      firstName: row.firstName ?? '',
      lastName: row.lastName ?? '',
      email: row.email,
      userType: row.userType,
      state: Number(row.state),
      createdAt: row.createdAt,
      permissions: Array.isArray(row.permissions) ? row.permissions : [],
    };
  }
}

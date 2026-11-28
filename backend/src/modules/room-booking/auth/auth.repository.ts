import { Inject, Injectable } from '@nestjs/common';
import { IDatabase, ITask } from 'pg-promise';
import { AuthUser, USER_TYPES } from '../permissions';

type Conn = IDatabase<any> | ITask<any>;

interface UserRow {
  id: string | number;
  email: string;
  password?: string;
  firstName: string | null;
  lastName: string | null;
  userType: AuthUser['userType'];
  state: number;
  permissions: string[] | null;
}

@Injectable()
export class AuthRepository {
  constructor(@Inject('PG_DB') private readonly db: IDatabase<any>) {}

  async findByEmail(email: string, conn: Conn = this.db) {
    return conn.oneOrNone<{
      id: string | number;
      email: string;
      password: string;
      firstName: string | null;
      lastName: string | null;
      userType: AuthUser['userType'];
      state: number;
    }>(
      `
        SELECT id,
               username AS email,
               password,
               first_name AS "firstName",
               last_name AS "lastName",
               user_type AS "userType",
               state
        FROM auth_users
        WHERE lower(username) = lower($1)
        LIMIT 1
      `,
      [email],
    );
  }

  async findAuthUser(id: number, conn: Conn = this.db): Promise<AuthUser | null> {
    const row = await conn.oneOrNone<UserRow>(
      `
        SELECT au.id,
               au.username AS email,
               au.first_name AS "firstName",
               au.last_name AS "lastName",
               au.user_type AS "userType",
               au.state,
               COALESCE(
                 (
                   SELECT json_agg(sp.code ORDER BY sp.code)
                   FROM auth_user_permissions aup
                   JOIN system_permissions sp
                     ON sp.id = aup.permission_id
                    AND sp.state = 1
                   WHERE aup.user_id = au.id
                     AND aup.state = 1
                 ),
                 '[]'::json
               ) AS permissions
        FROM auth_users au
        WHERE au.id = $1
      `,
      [id],
    );
    if (!row) return null;
    return this.toAuthUser(row);
  }

  async insertUser(
    input: {
      firstName: string;
      lastName: string;
      email: string;
      passwordHash: string;
      userType: (typeof USER_TYPES)[number];
    },
    conn: Conn = this.db,
  ): Promise<number> {
    const row = await conn.one<{ id: string | number }>(
      `
        INSERT INTO auth_users (
          created_at, state, first_name, last_name, gender, username, password, user_type
        ) VALUES (
          now(), 1, $1, $2, NULL, $3, $4, $5::user_types
        )
        RETURNING id
      `,
      [
        input.firstName,
        input.lastName,
        input.email,
        input.passwordHash,
        input.userType,
      ],
    );
    return Number(row.id);
  }

  toAuthUser(row: UserRow): AuthUser {
    const permissions = Array.isArray(row.permissions) ? row.permissions : [];
    const user: AuthUser = {
      id: Number(row.id),
      email: row.email,
      firstName: row.firstName ?? '',
      lastName: row.lastName ?? '',
      userType: row.userType,
      state: Number(row.state),
      permissions:
        row.userType === 'ADMIN'
          ? Array.from(new Set([...permissions]))
          : permissions,
    };
    return user;
  }
}

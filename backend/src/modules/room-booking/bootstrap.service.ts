import {
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IDatabase } from 'pg-promise';
import * as bcrypt from 'bcrypt';
import { ROOM_PERMISSIONS } from './permissions';
import { AuthRepository } from './auth/auth.repository';

@Injectable()
export class RoomBootstrapService implements OnModuleInit {
  private readonly logger = new Logger(RoomBootstrapService.name);

  constructor(
    @Inject('PG_DB') private readonly db: IDatabase<any>,
    private readonly config: ConfigService,
    private readonly authRepository: AuthRepository,
  ) {}

  async onModuleInit() {
    await this.ensurePermissions();
    await this.ensureAdministrator();
    await this.grantAdmins();
  }

  private async ensurePermissions() {
    for (const permission of ROOM_PERMISSIONS) {
      const existing = await this.db.oneOrNone<{ id: string; state: number }>(
        `
          SELECT id, state
          FROM system_permissions
          WHERE code = $1
          ORDER BY state DESC, created_at NULLS LAST
          LIMIT 1
        `,
        [permission.code],
      );
      if (!existing) {
        await this.db.none(
          `
            INSERT INTO system_permissions (
              created_at, state, version, code, name1, name2
            ) VALUES (now(), 1, 1, $1, $2, $2)
          `,
          [permission.code, permission.name],
        );
        continue;
      }
      if (existing.state !== 1) {
        await this.db.none(
          `
            UPDATE system_permissions
            SET state = 1, name1 = $2, updated_at = now()
            WHERE id = $1
          `,
          [existing.id, permission.name],
        );
      }
    }
  }

  private async ensureAdministrator() {
    const email = this.config.get<string>('ADMIN_EMAIL')?.trim().toLowerCase();
    const password = this.config.get<string>('ADMIN_PASSWORD');
    const activeAdmins = await this.db.one<{ count: number }>(
      `
        SELECT count(*)::int AS count
        FROM auth_users
        WHERE user_type = 'ADMIN' AND state = 1
      `,
    );

    if (!email || !password) {
      if (activeAdmins.count === 0) {
        throw new Error(
          'ADMIN_EMAIL and ADMIN_PASSWORD are required to create the initial administrator',
        );
      }
      this.logger.log('Administrator account already exists');
      return;
    }

    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new Error(
        'ADMIN_PASSWORD must be 8-72 characters and include a letter and a number',
      );
    }

    await this.db.tx(async (t) => {
      await t.one(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint) AS locked`, [
        `auth-user:${email}`,
      ]);
      const existing = await this.authRepository.findByEmail(email, t);
      let userId: number;
      if (!existing) {
        const passwordHash = await bcrypt.hash(password, 12);
        userId = await this.authRepository.insertUser(
          {
            firstName: 'System',
            lastName: 'Administrator',
            email,
            passwordHash,
            userType: 'ADMIN',
          },
          t,
        );
        this.logger.log(`Created administrator ${email}`);
      } else {
        userId = Number(existing.id);
        await t.none(
          `
            UPDATE auth_users
            SET user_type = 'ADMIN'::user_types,
                state = 1,
                updated_at = now()
            WHERE id = $1
          `,
          [userId],
        );
      }
      await this.grantAll(t, userId);
    });
  }

  private async grantAdmins() {
    const admins = await this.db.any<{ id: number }>(
      `
        SELECT id
        FROM auth_users
        WHERE user_type = 'ADMIN' AND state = 1
      `,
    );
    for (const admin of admins) {
      await this.grantAll(this.db, Number(admin.id));
    }
  }

  private async grantAll(conn: IDatabase<any>, userId: number) {
    await conn.none(
      `
        INSERT INTO auth_user_permissions (
          created_at, created_by, state, org_id, user_id, permission_id
        )
        SELECT now(), $1, 1, 1, $1, sp.id
        FROM system_permissions sp
        WHERE sp.state = 1
          AND sp.code = ANY($2::varchar[])
          AND NOT EXISTS (
            SELECT 1
            FROM auth_user_permissions aup
            WHERE aup.user_id = $1
              AND aup.permission_id = sp.id
              AND aup.state = 1
          )
      `,
      [userId, ROOM_PERMISSIONS.map((item) => item.code)],
    );
  }
}

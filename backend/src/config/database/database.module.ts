import { Module, Global, Logger } from '@nestjs/common';
import pgPromise from 'pg-promise';
import { ConfigService } from '@nestjs/config';

const logger = new Logger('DatabaseModule');

type TZRow = { TimeZone?: string; timezone?: string };

const initOptions: pgPromise.IInitOptions = {
  connect: async (e) => {
    const tz =
      (e.dc && typeof e.dc === 'object' && (e.dc as any).timezone) ||
      'Asia/Tashkent';

    try {
      // ✅ Postgres requires literal string for timezone
      const safeTz = tz.replace(/'/g, "''"); // escape quotes
      await e.client.query(`SET TIME ZONE '${safeTz}'`);

      const tzResult = (await e.client.query('SHOW TIMEZONE')) as {
        rows: TZRow[];
      };
    } catch (err) {
      logger.error(
        `Failed to set PostgreSQL timezone`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  },
};

const pgp = pgPromise(initOptions);

@Global()
@Module({
  providers: [
    {
      provide: 'PG_DB',
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const connectionString = config.get<string>('DATABASE_URL');

        if (!connectionString) {
          throw new Error('DATABASE_URL is not defined');
        }

        const timezone = config.get<string>('APP_TIMEZONE') || 'Asia/Tashkent';

        return pgp(connectionString, { timezone });
      },
    },
    ConfigService,
  ],
  exports: ['PG_DB'],
})
export class DatabaseModule {}

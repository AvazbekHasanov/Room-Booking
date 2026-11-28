import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { sanitizeBody } from '../utils/sanitize.util';

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const httpCtx = context.switchToHttp();
    const req = httpCtx.getRequest();
    const res = httpCtx.getResponse();

    const { method, originalUrl, query, body, ip } = req;
    const startTime = Date.now();

    this.logger.debug(
      `➡️ ${method} ${originalUrl} | ip=${ip} | query=${JSON.stringify(query)} | body=${JSON.stringify(
        sanitizeBody(body),
      )}`,
    );

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - startTime;
        this.logger.debug(
          `⬅️ ${method} ${originalUrl} | status=${res.statusCode} | ${duration}ms`,
        );
      }),
    );
  }
}

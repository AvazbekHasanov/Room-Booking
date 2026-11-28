import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { SKIP_RESPONSE_INTERCEPTOR_KEY } from '../decorators/skip-response-interceptor.decorator';

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();

    const skipInterceptor = this.reflector.getAllAndOverride<boolean>(
      SKIP_RESPONSE_INTERCEPTOR_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Skip interceptor if headers have already been sent (e.g., file streaming)
    // or if explicitly marked to skip
    if (response.headersSent || skipInterceptor) {
      return next.handle();
    }

    const now = performance.now();
    const explicitStatus = this.reflector.getAllAndOverride<number>(
      HTTP_CODE_METADATA,
      [context.getHandler(), context.getClass()],
    );
    response.status(explicitStatus || HttpStatus.OK);

    return next.handle().pipe(
      map((data) => {
        // Check again before sending response (in case headers were sent during async operation)
        if (response.headersSent) {
          return data;
        }

        return {
          success: true,
          timestamp: new Date().toISOString(),
          locale: request.headers['accept-language'] || 'uz',
          responseTime: `${(performance.now() - now).toFixed(2)}ms`,
          data,
        };
      }),
    );
  }
}

import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    // Skip if headers have already been sent (e.g., by streaming responses)
    if (response.headersSent) {
      this.logger.error(
        `Headers already sent for ${request.method} ${request.url}. Error: ${exception}`,
        exception instanceof Error ? exception.stack : undefined,
      );
      return;
    }

    const multerCode =
      typeof exception === 'object' && exception !== null
        ? (exception as { code?: string }).code
        : undefined;

    const status =
      multerCode === 'LIMIT_FILE_SIZE'
        ? HttpStatus.BAD_REQUEST
        : exception instanceof HttpException
          ? exception.getStatus()
          : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    const extraPayload: Record<string, any> =
      typeof exceptionResponse === 'object' && exceptionResponse !== null
        ? { ...(exceptionResponse as any) }
        : {};

    const message =
      multerCode === 'LIMIT_FILE_SIZE'
        ? 'Attachment exceeds the 10 MB limit'
        : typeof exceptionResponse === 'string'
          ? exceptionResponse
          : (exceptionResponse as any).message || 'Internal server error';

    const errorCode =
      typeof exceptionResponse === 'object' &&
      (exceptionResponse as any).errorCode
        ? (exceptionResponse as any).errorCode
        : null;

    // Keep the response clean: message/errorCode/statusCode are already mapped.
    delete extraPayload.message;
    delete extraPayload.errorCode;
    delete extraPayload.statusCode;

    // Silence Chrome DevTools well-known probes to avoid noisy logs
    const isDevToolsProbe =
      typeof request?.url === 'string' &&
      request.url.startsWith('/.well-known/appspecific/');

    if (!isDevToolsProbe) {
      this.logger.error(
        `${request.method} ${request.url} | status=${status} | message=${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    // Optionally short-circuit these probes with 204 No Content
    if (isDevToolsProbe) {
      return response.status(HttpStatus.NO_CONTENT).send();
    }

    response.status(status).json({
      success: false,
      timestamp: new Date().toISOString(),
      locale: request.headers['accept-language'] || 'uz',
      statusCode: status,
      message,
      errorCode,
      ...extraPayload,
    });
  }
}

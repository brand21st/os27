import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  type ErrorBody,
  ErrorCode,
  errorCodeByStatus,
  RequestValidationException,
} from "./errors.js";

const GENERIC_SERVER_MESSAGE =
  "Something went wrong on our side. Try again, and quote the request ID if you contact support.";

interface FastifyLikeError {
  statusCode: number;
  code?: string;
  message: string;
}

function isFastifyError(value: unknown): value is FastifyLikeError {
  return (
    value instanceof Error && typeof (value as Partial<FastifyLikeError>).statusCode === "number"
  );
}

/**
 * Turns every thrown error into the standard envelope:
 * `{ error: { code, message, details?, requestId } }`.
 * Server errors are logged in full but never leak internals to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger("Exceptions");

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();

    const { status, body } = this.toResponse(exception, String(request.id));

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `Unhandled error on ${request.method} ${request.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    void reply.status(status).send(body);
  }

  private toResponse(exception: unknown, requestId: string): { status: number; body: ErrorBody } {
    if (exception instanceof RequestValidationException) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          error: {
            code: ErrorCode.VALIDATION_FAILED,
            message: exception.message,
            details: { issues: exception.issues },
            requestId,
          },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let message = exception.message;
      let code: string | undefined;
      if (typeof response === "object" && response !== null) {
        const r = response as { message?: unknown; errorCode?: unknown };
        if (typeof r.message === "string") message = r.message;
        else if (Array.isArray(r.message)) message = r.message.map(String).join("; ");
        if (typeof r.errorCode === "string") code = r.errorCode;
      }
      return this.envelope(status, code, message, requestId);
    }

    // Errors raised by Fastify itself (malformed JSON, body too large, unsupported media type…).
    if (isFastifyError(exception) && exception.statusCode >= 400 && exception.statusCode < 500) {
      return this.envelope(exception.statusCode, undefined, exception.message, requestId);
    }

    return this.envelope(
      HttpStatus.INTERNAL_SERVER_ERROR,
      undefined,
      GENERIC_SERVER_MESSAGE,
      requestId,
    );
  }

  private envelope(status: number, code: string | undefined, message: string, requestId: string) {
    const isServerError = status >= HttpStatus.INTERNAL_SERVER_ERROR;
    return {
      status,
      body: {
        error: {
          code:
            code ??
            errorCodeByStatus[status] ??
            (isServerError ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST),
          message:
            isServerError && status !== HttpStatus.SERVICE_UNAVAILABLE
              ? GENERIC_SERVER_MESSAGE
              : message,
          requestId,
        },
      },
    };
  }
}

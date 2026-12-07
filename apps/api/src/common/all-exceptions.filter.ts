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
  asPgError,
  DOMAIN_ERROR_STATUS,
  isEngageMessage,
  parseDomainError,
  PgCode,
} from "./db-errors.js";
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
      let details: unknown;
      if (typeof response === "object" && response !== null) {
        const r = response as { message?: unknown; errorCode?: unknown; details?: unknown };
        if (typeof r.message === "string") message = r.message;
        else if (Array.isArray(r.message)) message = r.message.map(String).join("; ");
        if (typeof r.errorCode === "string") code = r.errorCode;
        // Client errors may carry structured details (e.g. flow validation issues).
        if (status < HttpStatus.INTERNAL_SERVER_ERROR && r.details !== undefined) details = r.details;
      }
      return this.envelope(status, code, message, requestId, details);
    }

    const pg = asPgError(exception);
    if (pg) {
      const mapped = this.fromDatabase(pg.code, isEngageMessage(pg) ? pg.message : undefined);
      if (mapped) return this.envelope(mapped.status, mapped.code, mapped.message, requestId);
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

  /** Database errors that reach the filter unhandled by a service. */
  private fromDatabase(
    code: string,
    safeMessage: string | undefined,
  ): { status: number; code: string; message: string } | null {
    switch (code) {
      case PgCode.UNIQUE_VIOLATION:
        return {
          status: HttpStatus.CONFLICT,
          code: ErrorCode.CONFLICT,
          message: "That already exists.",
        };
      case PgCode.FOREIGN_KEY_VIOLATION:
        return {
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          code: ErrorCode.VALIDATION_FAILED,
          message: "Something this refers to doesn't exist.",
        };
      case PgCode.CHECK_VIOLATION:
      case PgCode.NOT_NULL_VIOLATION:
      case PgCode.INVALID_TEXT:
      case PgCode.NUMERIC_OUT_OF_RANGE:
        return {
          status: HttpStatus.BAD_REQUEST,
          code: ErrorCode.VALIDATION_FAILED,
          message: "One of the values isn't allowed. Check the fields and try again.",
        };
      case PgCode.INSUFFICIENT_PRIVILEGE:
        return {
          status: HttpStatus.FORBIDDEN,
          code: ErrorCode.FORBIDDEN,
          message: safeMessage ?? "You don't have permission to do that.",
        };
      case PgCode.RAISE_EXCEPTION: {
        if (!safeMessage) return null;
        const domain = parseDomainError(safeMessage);
        if (domain) {
          return {
            status: DOMAIN_ERROR_STATUS[domain.code] ?? HttpStatus.CONFLICT,
            code: domain.code,
            message: domain.message,
          };
        }
        return { status: HttpStatus.CONFLICT, code: ErrorCode.CONFLICT, message: safeMessage };
      }
      case PgCode.NO_DATA_FOUND:
        return {
          status: HttpStatus.NOT_FOUND,
          code: ErrorCode.NOT_FOUND,
          message: safeMessage ?? "Not found.",
        };
      default:
        return null;
    }
  }

  private envelope(
    status: number,
    code: string | undefined,
    message: string,
    requestId: string,
    details?: unknown,
  ) {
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
          ...(details !== undefined && { details }),
          requestId,
        },
      },
    };
  }
}

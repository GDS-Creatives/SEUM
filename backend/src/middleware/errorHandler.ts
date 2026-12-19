import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/errors';
import { ZodError } from 'zod';
import { logger } from '../utils/logger';

function errorCode(status: number): string {
  const map: Record<number, string> = {
    400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN',
    404: 'NOT_FOUND', 409: 'CONFLICT', 422: 'VALIDATION_ERROR',
    429: 'TOO_MANY_REQUESTS', 500: 'INTERNAL_ERROR',
  };
  return map[status] || 'ERROR';
}

type DatabaseError = Error & { code?: string; constraint?: string };

/**
 * Translate PostgreSQL errors into safe HTTP responses.
 *
 * The client-facing contract is that a malformed path/query id must behave
 * like a missing record (404), never a 500 with the raw database message.
 * Anything we cannot classify stays a generic 500 — the real error is only
 * written to the server log.
 */
function translateDatabaseError(err: Error): { status: number; code: string; message: string } | null {
  const dbErr = err as DatabaseError;
  if (!dbErr.code) return null;

  switch (dbErr.code) {
    // invalid input syntax (e.g. a non-UUID in a :id route)
    case '22P02':
    case '22007': // invalid datetime format
    case '22003': // numeric out of range
      return { status: 404, code: 'NOT_FOUND', message: 'Resource not found' };
    case '23505': // unique_violation
      return { status: 409, code: 'CONFLICT', message: 'A record with these values already exists' };
    case '23503': // foreign_key_violation
      return { status: 409, code: 'CONFLICT', message: 'This record is referenced by other data or the related record does not exist' };
    case '23502': // not_null_violation
      return { status: 400, code: 'BAD_REQUEST', message: 'A required value is missing' };
    case '23514': // check_violation
      return { status: 400, code: 'BAD_REQUEST', message: 'A value violates a configured rule' };
    case '22001': // string_data_right_truncation
      return { status: 400, code: 'BAD_REQUEST', message: 'A value is too long' };
    case '57014': // query_canceled (statement_timeout / user cancel)
      return { status: 503, code: 'DB_TIMEOUT', message: 'The request took too long. Please try again.' };
    default:
      return null;
  }
}

export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: (err as any).code || errorCode(err.statusCode),
        message: err.message,
        details: (err as any).details ?? err.errors ?? undefined,
      },
    });
  }

  if (err instanceof ZodError) {
    const details = err.errors.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
    }));
    return res.status(422).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details,
      },
    });
  }

  const translated = translateDatabaseError(err);
  if (translated) {
    // Logged with detail so operators can debug, but the response carries no
    // SQL, table names, or constraint names.
    logger.warn(
      { code: (err as DatabaseError).code, constraint: (err as DatabaseError).constraint, message: err.message },
      'Database error translated to client-safe response',
    );
    return res.status(translated.status).json({
      success: false,
      error: { code: translated.code, message: translated.message },
    });
  }

  logger.error({ err, message: err.message, stack: err.stack }, 'Unhandled error');

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    },
  });
}

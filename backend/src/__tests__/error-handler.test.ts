import { errorHandler } from '../middleware/errorHandler';
import { NotFoundError } from '../utils/errors';
import { ZodError, z } from 'zod';

jest.mock('../utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const { logger } = require('../utils/logger');

function resMock() {
  const res: any = {
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}

function pgError(code: string, message: string, constraint?: string): Error {
  const err = new Error(message) as Error & { code: string; constraint?: string };
  err.code = code;
  if (constraint) err.constraint = constraint;
  return err;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('errorHandler', () => {
  it('returns the declared status for AppError', () => {
    const res = resMock();
    errorHandler(new NotFoundError('Trip not found'), {} as any, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Trip not found', details: undefined },
    });
  });

  it('returns 422 with field details for ZodError', () => {
    const res = resMock();
    const zodError = (() => {
      try {
        z.object({ name: z.string().min(1) }).parse({ name: '' });
      } catch (err) {
        return err as ZodError;
      }
      throw new Error('expected ZodError');
    })();

    errorHandler(zodError, {} as any, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json.mock.calls[0][0].error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
    });
    expect(res.json.mock.calls[0][0].error.details[0].field).toBe('name');
  });

  it('maps an invalid UUID (22P02) to a 404 without leaking the database message', () => {
    const res = resMock();
    const dbMessage = 'invalid input syntax for type uuid: "not-a-uuid"';

    errorHandler(pgError('22P02', dbMessage), {} as any, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({ success: false, error: { code: 'NOT_FOUND', message: 'Resource not found' } });
    expect(JSON.stringify(body)).not.toContain('uuid');
    expect(JSON.stringify(body)).not.toContain('invalid input syntax');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('maps a unique violation (23505) to a safe 409', () => {
    const res = resMock();

    errorHandler(
      pgError('23505', 'duplicate key value violates unique constraint "users_email_key"', 'users_email_key'),
      {} as any,
      res,
      jest.fn(),
    );

    expect(res.status).toHaveBeenCalledWith(409);
    const body = JSON.stringify(res.json.mock.calls[0][0]);
    expect(body).not.toContain('users_email_key');
    expect(body).not.toContain('duplicate key');
  });

  it('maps a statement timeout (57014) to a clear 503 instead of hanging or leaking SQL', () => {
    const res = resMock();

    errorHandler(pgError('57014', 'canceling statement due to statement timeout'), {} as any, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(503);
    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({
      success: false,
      error: { code: 'DB_TIMEOUT', message: 'The request took too long. Please try again.' },
    });
    expect(JSON.stringify(body)).not.toContain('statement timeout');
  });

  it('returns a generic 500 for unknown errors', () => {
    const res = resMock();

    errorHandler(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {} as any, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('ECONNREFUSED');
    expect(logger.error).toHaveBeenCalled();
  });
});

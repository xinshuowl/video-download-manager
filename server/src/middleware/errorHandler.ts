import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isAppError } from '../lib/errors';
import { logger } from '../lib/logger';

/** 包装异步路由，将 Promise 拒绝转发给错误处理中间件。 */
export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
}

export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (isAppError(err)) {
    res.status(err.httpStatus).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err && typeof err === 'object') {
    const bodyError = err as { status?: unknown; type?: unknown };
    if (bodyError.status === 413) {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: '请求内容过大' } });
      return;
    }
    if (bodyError.status === 400 && bodyError.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: '请求 JSON 格式错误' } });
      return;
    }
  }
  logger.error('unhandled error:', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
}

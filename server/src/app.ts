import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import apiRouter from './routes';
import { notFoundHandler, errorHandler } from './middleware/errorHandler';
import { logger } from './lib/logger';
import { config, PROJECT_ROOT } from './config';
import { FailureRateLimiter } from './lib/failureRateLimiter';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: http: https:",
  "media-src 'self' blob: http: https:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
].join('; ');

const AUTH_FAILURE_LIMIT = {
  maxFailures: 8,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  maxKeys: 1024,
} as const;

const configuredCorsOrigins = new Set(
  config.corsOrigins.flatMap((origin) => {
    try {
      return [new URL(origin).origin];
    } catch {
      return [];
    }
  }),
);

function hasSameOriginFetchMetadata(req: express.Request): boolean {
  const site = req.get('sec-fetch-site')?.toLowerCase();
  const mode = req.get('sec-fetch-mode')?.toLowerCase();
  const destination = req.get('sec-fetch-dest')?.toLowerCase();
  return site === 'same-origin' && (mode === 'cors' || mode === 'same-origin') && destination === 'empty';
}

function isCanonicalOrigin(origin: string): boolean {
  try {
    return origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

function isAllowedOrigin(req: express.Request, origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (!isCanonicalOrigin(origin)) return false;
    if (configuredCorsOrigins.has(parsed.origin)) return true;

    const requestHost = req.get('host')?.toLowerCase();
    if (!requestHost) return false;

    const requestUrl = new URL(`${req.protocol}://${requestHost}`);
    const originName = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const requestName = requestUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (parsed.protocol !== requestUrl.protocol || effectivePort(parsed) !== effectivePort(requestUrl)) return false;
    return originName === requestName || (isLoopbackName(originName) && isLoopbackName(requestName));
  } catch {
    return false;
  }
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  if (url.protocol === 'http:') return '80';
  if (url.protocol === 'https:') return '443';
  return '';
}

function hostName(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(`http://${value}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

function isLoopbackName(value: string): boolean {
  return value === 'localhost' || value === '::1' || /^127(?:\.\d{1,3}){3}$/.test(value);
}

function isTrustedUnauthenticatedHost(value: string | undefined): boolean {
  const requested = hostName(value);
  if (!requested) return false;
  const configured = config.host.toLowerCase().replace(/^\[|\]$/g, '');
  return requested === configured || (isLoopbackName(configured) && isLoopbackName(requested));
}

function secureTokenEqual(candidate: string, expected: string): boolean {
  const candidateDigest = createHash('sha256').update(candidate, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

function hasValidAuthorization(header: string | undefined): boolean {
  if (!header || !config.apiToken) return false;
  const bearer = /^Bearer\s+(.+)$/i.exec(header);
  if (bearer) return secureTokenEqual(bearer[1].trim(), config.apiToken);

  const basic = /^Basic\s+(.+)$/i.exec(header);
  if (!basic) return false;
  try {
    const decoded = Buffer.from(basic[1], 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0 || decoded.slice(0, separator) !== 'vdm') return false;
    return secureTokenEqual(decoded.slice(separator + 1), config.apiToken);
  } catch {
    return false;
  }
}

export function createApp(): express.Express {
  const app = express();
  const authFailures = new FailureRateLimiter(AUTH_FAILURE_LIMIT);

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    next();
  });

  app.use(['/api/settings/bilibili-auth', '/api/settings/instagram-auth', '/api/settings/douyin-auth'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', (req, res, next) => {
    if (!config.apiToken && !isTrustedUnauthenticatedHost(req.get('host'))) {
      res.status(403).json({ error: { code: 'HOST_NOT_ALLOWED', message: '请求主机不受信任' } });
      return;
    }
    const origin = req.get('origin');
    const allowedByFetchMetadata = origin ? isCanonicalOrigin(origin) && hasSameOriginFetchMetadata(req) : false;
    if (origin && !isAllowedOrigin(req, origin) && !allowedByFetchMetadata) {
      logger.warn('Rejected API origin', {
        method: req.method,
        path: req.path,
        host: req.get('host') ?? null,
        origin,
        secFetchSite: req.get('sec-fetch-site') ?? null,
        secFetchMode: req.get('sec-fetch-mode') ?? null,
        secFetchDest: req.get('sec-fetch-dest') ?? null,
      });
      res.status(403).json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: '请求来源不受信任' } });
      return;
    }
    next();
  });
  app.use(
    '/api',
    cors({
      // The preceding middleware has already rejected untrusted origins.
      origin: true,
      credentials: true,
    }),
  );
  app.use('/api', (req, res, next) => {
    if (!config.apiToken || req.method === 'OPTIONS' || req.path === '/health') {
      next();
      return;
    }
    const authorization = req.get('authorization');
    const clientKey = req.socket.remoteAddress ?? 'unknown';
    if (hasValidAuthorization(authorization)) {
      authFailures.clear(clientKey);
      next();
      return;
    }
    if (!authorization) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('WWW-Authenticate', 'Basic realm="VDM", charset="UTF-8"');
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: '需要有效的 API 凭据' } });
      return;
    }
    const rateLimit = authFailures.recordFailure(clientKey);
    res.setHeader('Cache-Control', 'no-store');
    if (rateLimit.limited) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
      res.status(429).json({
        error: { code: 'AUTH_RATE_LIMITED', message: '认证失败次数过多：请稍后重试' },
      });
      return;
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="VDM", charset="UTF-8"');
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: '需要有效的 API 凭据' } });
  });
  app.use(express.json({ limit: '2mb' }));

  // 请求日志
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        logger.debug(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
      }
    });
    next();
  });

  // 健康检查
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  app.use('/api', apiRouter);

  // 生产模式：托管前端构建产物（若存在）
  const webDist = path.join(PROJECT_ROOT, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(
      express.static(webDist, {
        setHeaders(res, filePath) {
          const relativePath = path.relative(webDist, filePath);
          const isHashedAsset = relativePath.split(path.sep)[0] === 'assets';
          res.setHeader(
            'Cache-Control',
            isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

import crypto from 'crypto';
import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Salted scrypt digest of the configured shift administrator password
const DEFAULT_CLEAR_SHIFT_SALT = '96aa379614c120dd24cbd23ab8564c90';
const DEFAULT_CLEAR_SHIFT_HASH =
  '503cf362d252c801af15c9c0c00a1546ec6e2a6245e707df04d4460fed40522421124ac8738a4e5b5c55ee9c31b3f01493a5a4b136d0d6179f6d6a94be0ee8e5';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const MAX_FAILED_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const MAX_RATE_LIMIT_ENTRIES = 5000;
const failedAttempts = new Map<string, RateLimitEntry>();

function getClientKey(req: express.Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function verifyPasswordAsync(submitted: string): Promise<boolean> {
  const envOverride = process.env.CLEAR_SHIFT_PASSWORD;
  if (typeof envOverride === 'string' && envOverride.length > 0) {
    const submittedDigest = crypto.createHash('sha256').update(submitted, 'utf8').digest();
    const expectedDigest = crypto.createHash('sha256').update(envOverride, 'utf8').digest();
    return crypto.timingSafeEqual(submittedDigest, expectedDigest);
  }

  const derived = await scryptAsync(submitted, DEFAULT_CLEAR_SHIFT_SALT, 64);
  const expected = Buffer.from(DEFAULT_CLEAR_SHIFT_HASH, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use('/api', express.json({ limit: '16kb' }));
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err instanceof SyntaxError) {
        res.status(400).json({ error: 'Invalid JSON request.' });
        return;
      }
      next(err);
    },
  );

  app.post('/api/clear-shift/verify', async (req, res) => {
    try {
      const now = Date.now();
      const clientKey = getClientKey(req);

      if (failedAttempts.size > 500) {
        for (const [key, entry] of failedAttempts.entries()) {
          if (entry.resetAt <= now) {
            failedAttempts.delete(key);
          }
        }
      }

      if (failedAttempts.size >= MAX_RATE_LIMIT_ENTRIES) {
        const oldestKey = failedAttempts.keys().next().value;
        if (typeof oldestKey === 'string') {
          failedAttempts.delete(oldestKey);
        }
      }

      const existing = failedAttempts.get(clientKey);
      if (existing && existing.resetAt > now && existing.count >= MAX_FAILED_ATTEMPTS) {
        const waitMinutes = Math.max(1, Math.ceil((existing.resetAt - now) / 60_000));
        res.status(429).json({
          error: `Too many incorrect attempts. Try again in ${waitMinutes} minute${waitMinutes > 1 ? 's' : ''}.`,
        });
        return;
      }

      const body = req.body as { password?: unknown } | undefined;
      const submitted = typeof body?.password === 'string' ? body.password : '';

      if (submitted.length === 0 || submitted.length > 128) {
        res.status(400).json({ error: 'Enter the administrator password to clear the shift.' });
        return;
      }

      const verified = await verifyPasswordAsync(submitted);
      if (!verified) {
        const active =
          existing && existing.resetAt > now
            ? existing
            : { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
        active.count += 1;
        failedAttempts.set(clientKey, active);

        const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - active.count);
        res.status(401).json({
          error:
            remaining > 0
              ? `Incorrect password. Shift data was not cleared (${remaining} attempt${remaining === 1 ? '' : 's'} left).`
              : 'Incorrect password. Too many failed attempts; try again in 5 minutes.',
        });
        return;
      }

      failedAttempts.delete(clientKey);
      res.json({ authorized: true });
    } catch {
      res.status(500).json({ error: 'Unable to verify administrator password right now.' });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        maxAge: '1y',
        immutable: true,
        index: false,
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MixFlow Dispatch server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

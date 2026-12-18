import crypto from 'crypto';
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
const failedAttempts = new Map<string, RateLimitEntry>();

function getClientKey(req: express.Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function verifyPassword(submitted: string): boolean {
  const envOverride = process.env.CLEAR_SHIFT_PASSWORD;
  if (typeof envOverride === 'string' && envOverride.length > 0) {
    const submittedDigest = crypto.createHash('sha256').update(submitted, 'utf8').digest();
    const expectedDigest = crypto.createHash('sha256').update(envOverride, 'utf8').digest();
    return crypto.timingSafeEqual(submittedDigest, expectedDigest);
  }

  const derived = crypto.scryptSync(submitted, DEFAULT_CLEAR_SHIFT_SALT, 64);
  const expected = Buffer.from(DEFAULT_CLEAR_SHIFT_HASH, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', express.json({ limit: '16kb' }));

  app.post('/api/clear-shift/verify', (req, res) => {
    const now = Date.now();
    const clientKey = getClientKey(req);

    if (failedAttempts.size > 500) {
      for (const [key, entry] of failedAttempts.entries()) {
        if (entry.resetAt <= now) {
          failedAttempts.delete(key);
        }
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

    if (!verifyPassword(submitted)) {
      const active = existing && existing.resetAt > now ? existing : { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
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
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MixFlow Dispatch server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

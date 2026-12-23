import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env, stripeFlags, discordFlags, simulatedPaymentsEnabled } from './env.mjs';
import { initDb, closeDb, dbInfo, flushSqlite } from './db.mjs';
import { runInstall } from './install.mjs';
import { apiDocs } from './docs.mjs';
import { publicBaseUrl, attachContext } from './auth.mjs';
import authRouter from './routes/auth.mjs';
import shopRouter from './routes/shop.mjs';
import clientRouter from './routes/client.mjs';
import adminCoreRouter from './routes/adminCore.mjs';
import adminOpsRouter from './routes/adminOps.mjs';
import v1Router from './routes/v1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (env.nodeEnv === 'production') res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
});

// Le webhook Stripe a besoin du corps brut : monté avant le parseur JSON.
app.use(
  '/api/shop/stripe/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  (req, _res, next) => {
    next();
  },
);

app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'neptune-fn',
    time: new Date().toISOString(),
    database: dbInfo(),
    integrations: { stripe: stripeFlags(), discord: discordFlags(), simulatedPayments: simulatedPaymentsEnabled() },
  });
});

app.get('/api/docs', (req, res) => res.json(apiDocs(publicBaseUrl(req))));

// Contexte de session (utilisateur + rôle relu en base) pour toute l'API :
// indispensable avant les routeurs admin et client qui vérifient req.ctx.
app.use('/api', attachContext);

app.use('/api/auth', authRouter);
app.use('/api/shop', shopRouter);
app.use('/api/admin', adminCoreRouter);
app.use('/api/admin', adminOpsRouter);
app.use('/api', clientRouter);

// API publique v1 (clé API secrète)
app.use('/v1', v1Router);

// Frontend compilé (Vite) + repli SPA
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) res.set('Cache-Control', 'no-cache');
        else if (/\.(js|css|woff2?|png|jpg|jpeg|svg|webp|avif)$/.test(filePath)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/v1/') || req.path === '/v1') return next();
    if (/\.\w+$/.test(req.path) && !req.path.endsWith('.html')) return next();
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.status(200).type('text/plain').send('NEPTUNE FN — le frontend n’est pas encore compilé. Lancez `npm run build`.');
  });
}

app.use((req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/v1')) {
    return res.status(404).json({ ok: false, error: { code: 'not_found', message: 'Route inconnue.' } });
  }
  return res.status(404).type('text/plain').send('Not found');
});

// Gestion d'erreurs : messages génériques en production, détails dans les logs serveur.
app.use((err, req, res, _next) => {
  const status = Number(err?.status || err?.statusCode || 500);
  const isBody = err?.type === 'entity.too.large';
  if (status >= 500) console.error('[neptune] erreur', req.method, req.path, err?.stack || err?.message || err);
  else console.warn('[neptune] requête refusée', req.method, req.path, status, err?.message);
  if (res.headersSent) return;
  res.status(isBody ? 413 : status).json({
    ok: false,
    error: {
      code: isBody ? 'payload_too_large' : status === 400 ? 'invalid_request' : status === 413 ? 'payload_too_large' : status >= 500 ? 'internal_error' : 'request_failed',
      message: isBody
        ? 'Contenu trop volumineux.'
        : status >= 500
          ? 'Erreur interne du serveur.'
          : String(err?.expose ? err.message : 'Requête invalide.'),
    },
  });
});

let server;
let shuttingDown = false;

async function start() {
  await initDb();
  await runInstall();
  server = app.listen(env.port, '0.0.0.0', () => {
    console.log(`[neptune] NEPTUNE FN en écoute sur http://0.0.0.0:${env.port} (${env.nodeEnv}, db=${dbInfo().driver})`);
    if (!stripeFlags().configured) console.warn('[neptune] Stripe non configuré — paiements en simulation.');
    if (!discordFlags().configured) console.warn('[neptune] Discord OAuth2 non configuré — connexion par repli.');
  });

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[neptune] ${signal} reçu, arrêt propre…`);
    try {
      await new Promise((resolve) => server.close(resolve));
    } catch {}
    try {
      await flushSqlite();
      await closeDb();
    } catch {}
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => console.error('[neptune] unhandledRejection', err));
}

start().catch((err) => {
  console.error('[neptune] échec du démarrage', err);
  process.exit(1);
});

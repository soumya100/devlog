const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const env = require('./config/env');
const { issueCsrfToken, verifyCsrfToken } = require('./middleware/csrf');
const routes = require('./routes');
const { apiLimiter, uploadReadLimiter } = require('./middleware/rateLimiter');
const { sanitizeInput } = require('./middleware/security');
const { notFoundHandler, centralizedErrorHandler } = require('./middleware/errorHandler');

const app = express();

// User uploads are served from a configurable persistent directory. Keep this
// route separate from the client build so it works in split and unified deploys.

// Trust reverse proxies (Render, Heroku, Cloudflare) - 1 hop
app.set('trust proxy', 1);

// Security Headers
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'https:', 'wss:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", 'https:'],
      },
    },
    // Helmet defaults to no COEP; external images remain supported.
  })
);

// Serve user uploads with the same security headers as API responses.
if (env.NODE_ENV !== 'production') {
  const uploads = express.Router();
  // New development uploads live in MongoDB; existing disk assets remain read-only.
  const LocalImage = require('./models/LocalImage');
  uploads.get('/:name', uploadReadLimiter, async (req, res, next) => {
    try {
      const name = req.params.name;
      if (typeof name !== 'string' || !/^[a-f0-9]{36}\.(?:jpg|png|webp|gif)$/.test(name)) return res.sendStatus(404);
      const image = await LocalImage.findOne({ name: { $eq: name } });
      if (!image) return next();
      switch (image.mimeType) {
        case 'image/jpeg': res.type('image/jpeg'); break;
        case 'image/png': res.type('image/png'); break;
        case 'image/webp': res.type('image/webp'); break;
        case 'image/gif': res.type('image/gif'); break;
        default: return res.sendStatus(404);
      }
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'public, max-age=604800, immutable');
      return res.send(Buffer.from(image.bytes));
    } catch (error) { return next(error); }
  }, express.static(env.UPLOAD_DIR, { fallthrough: false, index: false, maxAge: '7d', immutable: true }));
  // The same route limiter protects both database and legacy disk reads.
  uploads.use((_req, res) => res.sendStatus(404));
  app.use('/uploads', uploads);
}

// CORS setup
const configuredOrigins = (env.CLIENT_URL || '')
  .split(',')
  .map((url) => url.trim().replace(/\/$/, ''))
  .filter(Boolean);

// Development origins must never be implicitly trusted in production.
// Production browser origins come only from the explicitly configured CLIENT_URL list.
const developmentOrigins = env.NODE_ENV === 'production' ? [] : [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
];
const allowedOrigins = [...configuredOrigins, ...developmentOrigins]
  .filter(Boolean)
  .map((url) => url.replace(/\/$/, ''));

const isOriginAllowed = (origin) => {
  if (!origin) return true;
  const normalized = origin.replace(/\/$/, '');
  if (allowedOrigins.includes(normalized)) return true;

  // In development, permit local dev servers on any port (localhost, 127.0.0.1, LAN)
  if (env.NODE_ENV !== 'production') {
    if (
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized) ||
      /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(normalized)
    ) {
      return true;
    }
  }

  return false;
};

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Cross-Origin Request Blocked by CORS Policy'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'X-CSRF-Token'],
    exposedHeaders: ['set-cookie'],
  })
);

// HTTP Logging
if (env.NODE_ENV !== 'test') {
  // Never log query strings, which can contain OAuth codes or recovery tokens.
  morgan.token('safe-path', req => req.path);
  app.use(morgan(':method :safe-path :status :response-time ms'));
}

// Request parsers with size boundaries (supports compressed user profile image uploads)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser(env.COOKIE_SECRET));

// Cookie-authenticated state changes require a trusted browser origin. CORS
// alone does not prevent a cross-site form from reaching the server.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const cookieAuth = Boolean(req.cookies?.accessToken || req.cookies?.refreshToken || req.signedCookies?.accessToken || req.signedCookies?.refreshToken);
  if ((origin && !isOriginAllowed(origin)) || (!origin && req.get('sec-fetch-site') === 'cross-site') ||
      (cookieAuth && env.NODE_ENV === 'production' && !origin)) {
    return res.status(403).json({ success: false, error: { code: 'CSRF_ORIGIN_REJECTED', message: 'Request origin is not trusted' } });
  }
  // Cookie credentials are ambient, even if a Bearer header is also present.
  // Explicit non-browser API requests without cookies may use body/Bearer auth.
  const browserRequest = Boolean(origin || req.get('sec-fetch-site') || cookieAuth);
  if (browserRequest && env.NODE_ENV === 'production' && !origin) {
    return res.status(403).json({ success: false, error: { code: 'CSRF_ORIGIN_REJECTED', message: 'Request origin is not trusted' } });
  }
  // Token bootstrap has no side effects. POST avoids intermediaries that treat
  // GET requests differently; the trusted-origin gate above still applies.
  if (req.method === 'POST' && ['/api/v1/auth/csrf', '/api/auth/csrf'].includes(req.path)) return next();
  const presentedCsrfToken = req.get('X-CSRF-Token');
  const validCsrfToken = env.NODE_ENV === 'production'
    ? verifyCsrfToken(req.cookies['__Host-csrfToken'], presentedCsrfToken, req)
    : verifyCsrfToken(req.cookies.csrfToken, presentedCsrfToken, req);
  if (browserRequest && !validCsrfToken) {
    return res.status(403).json({ success: false, error: { code: 'CSRF_TOKEN_INVALID', message: 'Missing or invalid CSRF token' } });
  }
  return next();
});

// NoSQL injection sanitizer
app.use(sanitizeInput);

// General rate limiter on all API endpoints
app.use('/api', apiLimiter);

// Anonymous server-rendered article pages and social cards. Separate from JSON API.
const publicSeo = require('./controllers/publicSeoController');
app.get('/render/articles/:id', apiLimiter, publicSeo.article);
app.get('/render/social/:id', apiLimiter, publicSeo.social);

// Public discovery metadata; keep JSON API responses out of search results.
app.get('/sitemap.xml', apiLimiter, require('./controllers/sitemapController').getSitemap);
app.use('/api', (req, res, next) => {
  if (!/^(?:\/v1)?\/(?:sitemap|rss)\.xml\/?$/.test(req.path)) res.set('X-Robots-Tag', 'noindex');
  next();
});

// Issue a non-cacheable session-bound token before browser mutations.
app.get(['/api/v1/auth/csrf', '/api/auth/csrf'], issueCsrfToken);
app.post(['/api/v1/auth/csrf', '/api/auth/csrf'], issueCsrfToken);

// Versioned API Routes (and /api compatibility alias for provider callbacks)
app.use('/api/v1', routes);
app.use('/api', routes);

// Serve static client build if present (Unified Single-Service Deployment on Render)
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('/{*splat}', (req, res, next) => {
    if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/socket.io')) {
      return next();
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// 404 Route Handler
app.use(notFoundHandler);

// Centralized Error Handler
app.use(centralizedErrorHandler);

module.exports = app;

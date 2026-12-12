const crypto = require('node:crypto');
const env = require('../config/env');

const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && value.length === 64;
const cookieName = () => env.NODE_ENV === 'production' ? '__Host-csrfToken' : 'csrfToken';
const cookieValue = (req, name) => req.cookies?.[name] || req.signedCookies?.[name] || '';
function tokenFor(nonce, req) {
  // Bind to the current browser session, including refresh-only sessions.
  // Auth cookies remain HttpOnly and are never returned in the CSRF response.
  return crypto.createHmac('sha256', env.COOKIE_SECRET)
    .update(JSON.stringify(['devlog-csrf-v1', nonce, cookieValue(req,'refreshToken'), cookieValue(req,'accessToken')]))
    .digest('hex');
}

function issueCsrfToken(req, res) {
  let nonce = req.cookies?.[cookieName()];
  if (!hex(nonce)) {
    nonce = crypto.randomBytes(32).toString('hex');
    const production = env.NODE_ENV === 'production';
    res.cookie(cookieName(), nonce, {
      httpOnly: true, secure: production, sameSite: production ? 'none' : 'lax',
      path: '/', maxAge: 7 * 24 * 60 * 60 * 1000,
      ...(production ? { partitioned: true } : {}),
    });
  }
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  return res.json({ success: true, data: { csrfToken: tokenFor(nonce, req) } });
}

function verifyCsrfToken(nonce, presented, req) {
  if (!hex(nonce) || !hex(presented)) return false;
  return crypto.timingSafeEqual(Buffer.from(presented, 'hex'), Buffer.from(tokenFor(nonce, req), 'hex'));
}

module.exports = { issueCsrfToken, verifyCsrfToken };

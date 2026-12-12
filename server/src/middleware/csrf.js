const crypto = require('node:crypto');
const env = require('../config/env');

const WINDOW_MS = 5 * 60 * 1000;
const hex = value => typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/.test(value);
const cookieValue = (req, name) => req.cookies?.[name] || req.signedCookies?.[name] || '';
function tokenFor(req, window) {
  // Prefer the rotating refresh cookie: access-token expiry alone must not
  // invalidate an otherwise valid CSRF token. No separate cookie is required,
  // so a proxy stripping Set-Cookie from a GET cannot break authentication.
  const refresh = cookieValue(req, 'refreshToken');
  const access = cookieValue(req, 'accessToken');
  const scope = refresh ? ['refresh', refresh] : access ? ['access', access] : ['anonymous'];
  return crypto.createHmac('sha256', env.COOKIE_SECRET)
    .update(JSON.stringify(['devlog-csrf-v2', window, ...scope]))
    .digest('hex');
}

function issueCsrfToken(req, res) {
  // Anonymous bootstrap tokens carry no authority: browser writes still require
  // a trusted Origin and the non-simple X-CSRF-Token header. A token issued
  // without session cookies cannot authorize a cookie-authenticated mutation.
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  return res.json({ success: true, data: { csrfToken: tokenFor(req, Math.floor(Date.now() / WINDOW_MS)) } });
}

function verifyCsrfToken(presented, req) {
  if (!hex(presented)) return false;
  const window = Math.floor(Date.now() / WINDOW_MS);
  const received = Buffer.from(presented, 'hex');
  return [window, window - 1].some(value =>
    crypto.timingSafeEqual(received, Buffer.from(tokenFor(req, value), 'hex')));
}

module.exports = { issueCsrfToken, verifyCsrfToken };

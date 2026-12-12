const request = require('supertest');
const app = require('../../src/app');
const origin = 'http://localhost:5173';
const endpoint = '/api/v1/auth/csrf';
const mutation = '/api/v1/auth/logout';
const tokenError = res => expect(res.body.error.code).toBe('CSRF_TOKEN_INVALID');

describe('Session-bound browser CSRF protection', () => {
  test('issues a non-cacheable token without requiring a separate cookie', async () => {
    const res = await request(app).post(endpoint).set('Origin', origin).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.csrfToken).toMatch(/^[a-f0-9]{64}$/);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBe(origin);
    const legacy = await request(app).get(endpoint).set('Origin', origin);
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.csrfToken).toMatch(/^[a-f0-9]{64}$/);
  });
  test('rejects browser login and cookie-authenticated mutations without tokens', async () => {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', origin).send({email:'fixture@example.test',password:'Password123!'});
    expect(login.status).toBe(403); tokenError(login);
    const logout = await request(app).post(mutation).set('Cookie', 'refreshToken=fixture').send({});
    expect(logout.status).toBe(403); tokenError(logout);
  });
  test('rejects forged, anonymous and cross-session tokens even with Bearer headers', async () => {
    const a = await request(app).get(endpoint).set('Cookie', 'accessToken=fixture-a');
    const anonymous = await request(app).get(endpoint);
    for (const [cookie, token] of [
      ['accessToken=fixture-a', '0'.repeat(64)],
      ['accessToken=fixture-b', a.body.data.csrfToken],
      ['accessToken=fixture-a', anonymous.body.data.csrfToken],
      ['refreshToken=fixture-b', a.body.data.csrfToken],
    ]) {
      const res = await request(app).patch('/api/v1/auth/profile').set('Cookie', cookie).set('Authorization', 'Bearer fixture').set('X-CSRF-Token', token).set('Origin', origin).send({bio:'not allowed'});
      expect(res.status).toBe(403); tokenError(res);
    }
  });
  test('valid token reaches authentication without a CSRF nonce cookie', async () => {
    const a = await request(app).get(endpoint).set('Cookie','accessToken=fixture');
    const res = await request(app).patch('/api/v1/auth/profile').set('Cookie','accessToken=fixture').set('X-CSRF-Token',a.body.data.csrfToken).set('Origin',origin).send({bio:'example'});
    expect(res.status).toBe(401);
    expect((await request(app).patch('/api/v1/auth/profile').set('Authorization','Bearer invalid').send({bio:'example'})).status).toBe(401);
  });
  test('access cookie expiry does not invalidate a refresh-bound CSRF token', async () => {
    const a = await request(app).post(endpoint).set('Origin',origin).set('Cookie','refreshToken=fixture; accessToken=old').send({});
    const res = await request(app).post('/api/v1/auth/refresh').set('Origin',origin).set('Cookie','refreshToken=fixture').set('X-CSRF-Token',a.body.data.csrfToken).send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });
  test('token cannot be read or bootstrapped from an untrusted origin', async () => {
    for (const method of ['get', 'post']) {
      const res = await request(app)[method](endpoint).set('Origin','https://untrusted.example');
      expect(res.status).toBe(403);
      expect(res.body.data?.csrfToken).toBeUndefined();
    }
  });

  test('existing legacy nonce is an additional binding, not a requirement for new sessions', async () => {
    const legacy = 'a'.repeat(64);
    const other = 'b'.repeat(64);
    const csrf = await request(app).post(endpoint).set('Origin', origin)
      .set('Cookie', 'accessToken=fixture; csrfToken=' + legacy).send({});
    expect(csrf.status).toBe(200);
    const token = csrf.body.data.csrfToken;
    const mutate = cookie => request(app).patch('/api/v1/auth/profile')
      .set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', token).send({bio:'example'});
    expect((await mutate('accessToken=fixture; csrfToken=' + legacy)).status).toBe(401);
    for (const cookie of ['accessToken=fixture; csrfToken=' + other, 'accessToken=fixture']) {
      const res = await mutate(cookie);
      expect(res.status).toBe(403); tokenError(res);
    }
    const fresh = await request(app).post(endpoint).set('Origin', origin)
      .set('Cookie', 'accessToken=fixture').send({});
    expect(fresh.headers['set-cookie']).toBeUndefined();
    expect(fresh.body.data.csrfToken).not.toBe(token);
    const res = await request(app).patch('/api/v1/auth/profile').set('Origin', origin)
      .set('Cookie', 'accessToken=fixture').set('X-CSRF-Token', fresh.body.data.csrfToken).send({bio:'example'});
    expect(res.status).toBe(401);
  });

  test('preflight allows the CSRF request header', async () => {
    const res = await request(app).options('/api/v1/auth/profile').set('Origin',origin).set('Access-Control-Request-Method','PATCH').set('Access-Control-Request-Headers','x-csrf-token');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-headers'].toLowerCase()).toContain('x-csrf-token');
  });
});

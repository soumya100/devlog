const request = require('supertest');
const app = require('../../src/app');
const origin = 'http://localhost:5173';
const endpoint = '/api/v1/auth/csrf';
const mutation = '/api/v1/auth/logout';
const tokenError = res => expect(res.body.error.code).toBe('CSRF_TOKEN_INVALID');
const nonce = res => res.headers['set-cookie'][0].split(';')[0];

describe('Session-bound browser CSRF protection',()=>{
  test('issues a non-cacheable token with an HttpOnly host-only cookie',async()=>{
    const res=await request(app).get(endpoint).set('Origin',origin);
    expect(res.status).toBe(200);
    expect(res.body.data.csrfToken).toMatch(/^[a-f0-9]{64}$/);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(res.headers['set-cookie'][0]).not.toMatch(/Domain=/i);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
  });
  test('rejects browser login and cookie-authenticated mutations without tokens',async()=>{
    const login=await request(app).post('/api/v1/auth/login').set('Origin',origin).send({email:'fixture@example.test',password:'Password123!'});
    expect(login.status).toBe(403);tokenError(login);
    const logout=await request(app).post(mutation).set('Cookie','refreshToken=fixture').send({});
    expect(logout.status).toBe(403);tokenError(logout);
  });
  test('rejects missing, forged and cross-session CSRF tokens, even with Bearer headers',async()=>{
    const a=await request(app).get(endpoint).set('Cookie','accessToken=fixture-a');
    const b=await request(app).get(endpoint).set('Cookie','accessToken=fixture-b');
    for(const [cookie,token] of [
      [nonce(a),'0'.repeat(64)],
      [nonce(b)+'; accessToken=fixture-b',a.body.data.csrfToken],
      [nonce(a)+'; accessToken=fixture-b',a.body.data.csrfToken],
    ]){
      const res=await request(app).patch('/api/v1/auth/profile').set('Cookie',cookie).set('Authorization','Bearer fixture').set('X-CSRF-Token',token).set('Origin',origin).send({bio:'not allowed'});
      expect(res.status).toBe(403);tokenError(res);
    }
  });
  test('valid token reaches auth validation; explicit non-cookie clients still work',async()=>{
    const a=await request(app).get(endpoint).set('Cookie','accessToken=fixture');
    const res=await request(app).patch('/api/v1/auth/profile').set('Cookie',nonce(a)+'; accessToken=fixture').set('X-CSRF-Token',a.body.data.csrfToken).set('Origin',origin).send({bio:'example'});
    expect(res.status).toBe(401);
    expect((await request(app).patch('/api/v1/auth/profile').set('Authorization','Bearer invalid').send({bio:'example'})).status).toBe(401);
  });
  test('token cannot be read from an untrusted origin',async()=>{
    const res=await request(app).get(endpoint).set('Origin','https://untrusted.example');
    expect(res.status).toBe(403);
    expect(res.body.data?.csrfToken).toBeUndefined();
  });
  test('preflight allows the CSRF request header',async()=>{
    const res=await request(app).options('/api/v1/auth/profile').set('Origin',origin).set('Access-Control-Request-Method','PATCH').set('Access-Control-Request-Headers','x-csrf-token');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-headers'].toLowerCase()).toContain('x-csrf-token');
  });
});

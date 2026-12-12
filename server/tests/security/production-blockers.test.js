const https = require('node:https');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const User = require('../../src/models/User');
const Post = require('../../src/models/Post');
const SavedPost = require('../../src/models/SavedPost');
const ReadingHistory = require('../../src/models/ReadingHistory');
const { recordReading, getReadingHistory } = require('../../src/services/readingHistoryService');
const savedPostController = require('../../src/controllers/savedPostController');
const authService = require('../../src/services/authService');
const env = require('../../src/config/env');
const { uploadImage } = require('../../src/controllers/uploadController');

const serverRoot = path.resolve(__dirname, '../..');

const runNode = (script, overrides = {}) => spawnSync(process.execPath, ['-e', script], {
  cwd: serverRoot,
  encoding: 'utf8',
  timeout: 10000,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: 'production-access-secret-0123456789-ABCDEFG',
    JWT_REFRESH_SECRET: 'production-refresh-secret-0123456789-ABCDEFG',
    COOKIE_SECRET: 'production-cookie-secret-0123456789-ABCDEFG',
    MONGODB_URI: '',
    UPLOAD_DIR: '/var/data/uploads',
    CLOUDINARY_CLOUD_NAME: 'test-cloud',
    CLOUDINARY_API_KEY: 'test-api-key',
    CLOUDINARY_API_SECRET: 'test-api-secret',
    ...overrides,
  },
});

const makeResponse = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

const unique = () => new mongoose.Types.ObjectId().toString();

const createUser = (suffix) => User.create({
  username: `user_${suffix}`,
  email: `${suffix}@example.test`,
  password: 'TestPassword123!',
});

const createPost = (author, status = 'scheduled') => Post.create({
  title: `Visibility test ${unique()}`,
  slug: `visibility-test-${unique()}`,
  content: 'This article body must never leak to an unrelated reader.',
  excerpt: 'Visibility regression fixture',
  author: author._id,
  status,
  publishedAt: status === 'published' ? new Date() : null,
});

describe('production security regression guards', () => {
  it('rejects missing production signing secrets instead of using development defaults', () => {
    const result = runNode(
      "const env = require('./src/config/env'); env.validateProductionConfig();",
      { JWT_ACCESS_SECRET: '', JWT_REFRESH_SECRET: '', COOKIE_SECRET: '' }
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('JWT_ACCESS_SECRET');
    expect(result.stderr).not.toContain('dev_secret_access_key');
  });

  it('rejects production startup without Cloudinary persistent image storage credentials', () => {
    const result = runNode(
      "const env = require('./src/config/env'); env.validateProductionConfig();",
      { CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '' }
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('CLOUDINARY_CLOUD_NAME');
  });

  it('requires explicit administrator credentials for the production provisioning command', () => {
    const result = runNode(
      "require('./src/scripts/provisionAdmin')().then(() => process.exit(2)).catch((error) => { console.log(error.message); process.exit(error.message.includes('ADMIN_EMAIL') ? 0 : 3); });",
      { ADMIN_EMAIL: '', ADMIN_USERNAME: '', ADMIN_PASSWORD: '' }
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('ADMIN_EMAIL');
  });

  it('does not register the development OAuth endpoint in production', () => {
    const result = runNode(
      "const router = require('./src/routes/authRoutes'); const enabled = router.stack.some((layer) => layer.route && layer.route.path === '/oauth/dev'); process.exit(enabled ? 2 : 0);",
      { ENABLE_DEV_OAUTH: 'true' }
    );

    expect(result.status).toBe(0);
  });

  it('keeps the development OAuth endpoint opt-in outside production', () => {
    const result = runNode(
      "const router = require('./src/routes/authRoutes'); const enabled = router.stack.some((layer) => layer.route && layer.route.path === '/oauth/dev'); process.exit(enabled ? 0 : 2);",
      { NODE_ENV: 'test', ENABLE_DEV_OAUTH: 'true' }
    );

    expect(result.status).toBe(0);
  });


  it('skips automatic administrator and sample-data seeding in production', () => {
    const result = runNode(
      "const mongoose = require('mongoose'); const { ensureInitialData } = require('./src/server'); ensureInitialData().then(() => process.exit(mongoose.connection.readyState === 0 ? 0 : 2));"
    );

    expect(result.status).toBe(0);
  });

  it('blocks the destructive sample seed script in production', () => {
    const result = runNode(
      "require('./src/scripts/seed')().then(() => process.exit(2)).catch((error) => { console.log(error.message); process.exit(error.message.includes('disabled in production') ? 0 : 3); });"
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('disabled in production');
  });

  it('refuses production startup without MONGODB_URI and does not start MongoMemoryServer', () => {
    const result = runNode(
      "require('./src/config/database').connectDB().then(() => process.exit(2)).catch((error) => { console.log(error.message); process.exit(error.message.includes('MONGODB_URI is required') ? 0 : 3); });"
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('MONGODB_URI is required in production');
  });
});

  it('does not trust localhost development origins when NODE_ENV is production', () => {
    const origin = 'http://localhost:5173';
    const script = `
      const http = require('http');
      const app = require('./src/app');
      const server = app.listen(0, () => {
        const request = http.request({
          port: server.address().port,
          method: 'OPTIONS',
          path: '/api/v1/health',
          headers: {
            Origin: ${JSON.stringify(origin)},
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'content-type'
          }
        }, (response) => {
          const allowedOrigin = response.headers['access-control-allow-origin'];
          server.close(() => process.exit(allowedOrigin ? 2 : 0));
        });
        request.on('error', () => server.close(() => process.exit(3)));
        request.end();
      });
    `;
    const result = runNode(script, { CLIENT_URL: 'https://devlog.example.com' });

    expect(result.status).toBe(0);
  });



describe('production image storage', () => {
  const mockDelivery = (statusCode, contentType) => vi.spyOn(https, 'request').mockImplementation((options, callback) => {
    const request = new EventEmitter();
    request.end = () => {
      const response = new EventEmitter();
      Object.assign(response, { statusCode, headers: { 'content-type': contentType }, destroy: vi.fn() });
      callback(response);
    };
    return request;
  });
  const originalEnv = {
    NODE_ENV: env.NODE_ENV,
    CLOUDINARY_CLOUD_NAME: env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET,
  };

  afterEach(() => {
    Object.assign(env, originalEnv);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uploads validated image bytes to Cloudinary and returns its HTTPS CDN URL', async () => {
    Object.assign(env, {
      NODE_ENV: 'production',
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: 'test-api-key',
      CLOUDINARY_API_SECRET: 'test-api-secret',
    });
    let delivered;
    const fetchMock = vi.fn()
      .mockImplementationOnce(async (_url, options) => {
        const public_id = options.body.get('public_id');
        delivered = 'https://res.cloudinary.com/test-cloud/image/upload/v1/' + public_id + '.png';
        return { ok: true, json: async () => ({ secure_url: delivered, type:'upload', resource_type:'image', public_id, version:1, format:'png' }) };
      });
    vi.stubGlobal('fetch', fetchMock);
    const delivery = mockDelivery(206, 'image/png');

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
    const req = { body: { dataUrl: `data:image/png;base64,${png}` } };
    const res = makeResponse();

    await uploadImage(req, res, (error) => { throw error; });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(delivery).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/upload');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toMatch(/^Basic /);
    expect(res.statusCode).toBe(201);
    expect(fetchMock.mock.calls[0][1].body.get('access_control')).toBeNull();
    expect(fetchMock.mock.calls[0][1].body.get('folder')).toBeNull();
    expect(fetchMock.mock.calls[0][1].body.get('transformation')).toBe('c_limit,h_1920,w_1920,q_auto:good');
    expect(fetchMock.mock.calls[0][1].body.get('tags')).toBe('devlog-optimized-v1');
    expect(fetchMock.mock.calls[0][1].body.get('public_id')).toMatch(/^blog-platform\/[a-f0-9]{36}$/);
    expect(delivery.mock.calls[0][0]).toMatchObject({
      protocol:'https:', hostname:'res.cloudinary.com', port:443, path:new URL(delivered).pathname, method:'GET',
    });
    expect(delivery.mock.calls[0][0].headers).not.toHaveProperty('Authorization');
    expect(delivery.mock.calls[0][0].headers).not.toHaveProperty('Cookie');
    expect(res.body.data.url).toBe(delivered);
  });

  it.each([302,401,403,404,200])('rejects a CDN response that is not a publicly delivered image (%s)', async status => {
    Object.assign(env,{ NODE_ENV:'production', CLOUDINARY_CLOUD_NAME:'test-cloud', CLOUDINARY_API_KEY:'test-api-key', CLOUDINARY_API_SECRET:'test-api-secret' });
    const fetchMock=vi.fn().mockImplementationOnce(async (_url,options)=>{
      const public_id=options.body.get('public_id');
      return {ok:true,json:async()=>({secure_url:'https://res.cloudinary.com/test-cloud/image/upload/v1/'+public_id+'.png',public_id,version:1,format:'png',type:'upload',resource_type:'image'})};
    }).mockResolvedValueOnce({ok:true,json:async()=>({result:'ok'})});
    vi.stubGlobal('fetch',fetchMock);
    mockDelivery(status,status===200?'text/html':'image/png');
    const req={body:{dataUrl:'data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')}};
    const res=makeResponse();
    await uploadImage(req,res,error=>{throw error;});
    expect(res.statusCode).toBe(502);
    expect(res.body.data).toBeUndefined();
    expect(res.body.message).toContain('public delivery is unavailable');
    expect(res.body.code).toBe('IMAGE_STORAGE_PUBLIC_DELIVERY_FAILED');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/destroy');
    expect(fetchMock.mock.calls[1][1].body.get('public_id')).toBe(fetchMock.mock.calls[0][1].body.get('public_id'));
    expect(fetchMock.mock.calls[1][1].body.get('invalidate')).toBe('true');
  });

  it.each([true,false])('rejects an invalid provider URL and attempts cleanup even when destroy success is %s', async cleanupSucceeds => {
    Object.assign(env,{NODE_ENV:'production',CLOUDINARY_CLOUD_NAME:'test-cloud',CLOUDINARY_API_KEY:'test-api-key',CLOUDINARY_API_SECRET:'test-api-secret'});
    const fetchMock=vi.fn()
      .mockImplementationOnce(async (_url,options)=>({
        ok:true,json:async()=>({secure_url:'https://example.com/invalid.png',public_id:options.body.get('public_id'),version:1,format:'png',type:'upload',resource_type:'image'}),
      }))
      .mockResolvedValueOnce({ok:cleanupSucceeds,json:async()=>({result:cleanupSucceeds?'ok':'error'})});
    vi.stubGlobal('fetch',fetchMock);
    const res=makeResponse();
    await uploadImage({body:{dataUrl:'data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')}},res,error=>{throw error;});
    expect(res.statusCode).toBe(502);
    expect(res.body.code).toBe('IMAGE_STORAGE_INVALID_URL');
    expect(res.body.data).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/destroy');
    expect(fetchMock.mock.calls[1][1].body.get('public_id')).toBe(fetchMock.mock.calls[0][1].body.get('public_id'));
  });

  it.each([
    [401, 'Invalid API key', 'IMAGE_STORAGE_AUTH_FAILED', 502],
    [403, 'Upload not allowed', 'IMAGE_STORAGE_RESTRICTED', 502],
    [429, 'Quota exceeded', 'IMAGE_STORAGE_LIMIT', 502],
    [400, 'Invalid image file', 'IMAGE_FILE_REJECTED', 422],
    [400, 'Invalid upload parameter', 'IMAGE_STORAGE_REQUEST_REJECTED', 502],
    [500, 'Unexpected provider failure', 'IMAGE_STORAGE_UPLOAD_FAILED', 502],
  ])('reports safe storage failure categories (%s)', async (status, detail, code, expectedStatus) => {
    Object.assign(env, {NODE_ENV:'production', CLOUDINARY_CLOUD_NAME:'test-cloud', CLOUDINARY_API_KEY:'test-api-key', CLOUDINARY_API_SECRET:'test-api-secret'});
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status, json: async () => ({error:{message: detail + ' secret-fixture-never-log'}}),
    }));
    const res = makeResponse();
    await uploadImage({body:{dataUrl:'data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')}}, res, error => {throw error;});
    expect(res.statusCode).toBe(expectedStatus);
    expect(res.body.code).toBe(code);
    expect(res.body.data).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('secret-fixture-never-log');
    expect(log).toHaveBeenCalledWith(expect.stringContaining(code));
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-fixture-never-log');
  });

  it('fails closed when Cloudinary rejects an upload and never writes to local disk', async () => {
    Object.assign(env, {
      NODE_ENV: 'production',
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: 'test-api-key',
      CLOUDINARY_API_SECRET: 'test-api-secret',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { message: 'provider internal detail' } }),
    }));

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
    const req = { body: { dataUrl: `data:image/png;base64,${png}` } };
    const res = makeResponse();

    await uploadImage(req, res, (error) => { throw error; });

    expect(res.statusCode).toBe(502);
    expect(res.body.message).toBe('Image storage provider rejected the upload');
    expect(JSON.stringify(res.body)).not.toContain('provider internal detail');
  });
});

describe('unpublished post visibility in reader features', () => {
  it('rejects another user recording a scheduled article in reading history', async () => {
    const author = await createUser(unique());
    const reader = await createUser(unique());
    const scheduledPost = await createPost(author, 'scheduled');

    await expect(recordReading(reader._id, scheduledPost._id))
      .rejects.toMatchObject({ statusCode: 404, code: 'POST_NOT_FOUND' });
  });

  it('does not populate previously recorded scheduled posts in reading history', async () => {
    const author = await createUser(unique());
    const reader = await createUser(unique());
    const scheduledPost = await createPost(author, 'scheduled');
    await ReadingHistory.create({ user: reader._id, post: scheduledPost._id });

    const history = await getReadingHistory(reader._id);

    expect(history).toHaveLength(1);
    expect(history[0].post).toBeNull();
  });

  it('does not allow another user to save a scheduled article', async () => {
    const author = await createUser(unique());
    const reader = await createUser(unique());
    const scheduledPost = await createPost(author, 'scheduled');
    const req = { params: { postId: scheduledPost._id.toString() }, user: { _id: reader._id } };
    const res = makeResponse();
    let forwardedError;

    await savedPostController.savePost(req, res, (error) => { forwardedError = error; });

    expect(forwardedError).toMatchObject({ statusCode: 404, code: 'POST_NOT_FOUND' });
    expect(await SavedPost.countDocuments({ user: reader._id, post: scheduledPost._id })).toBe(0);
  });

  it('does not return previously saved scheduled articles or their content', async () => {
    const author = await createUser(unique());
    const reader = await createUser(unique());
    const scheduledPost = await createPost(author, 'scheduled');
    await SavedPost.create({ user: reader._id, post: scheduledPost._id });

    const req = { user: { _id: reader._id } };
    const res = makeResponse();
    await savedPostController.listSavedPosts(req, res, (error) => { throw error; });

    expect(res.statusCode).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('blocks linking an existing account using an unverified Facebook email', async () => {
    const admin = await User.create({
      username: `admin_${unique()}`,
      email: `admin_${unique()}@example.test`,
      password: 'TestPassword123!',
      role: 'ADMIN',
    });

    await expect(authService.oauthLogin({
      provider: 'facebook',
      email: admin.email,
      name: 'Untrusted Provider',
      providerId: `facebook_${unique()}`,
      emailVerified: false,
    })).rejects.toMatchObject({ statusCode: 409, code: 'OAUTH_ACCOUNT_LINK_REQUIRED' });

    const unchangedAdmin = await User.findById(admin._id);
    expect(unchangedAdmin.role).toBe('ADMIN');
    expect(unchangedAdmin.facebookId).toBeUndefined();
  });

  it('allows a new Facebook identity without trusting an unverified email address', async () => {
    const providerId = `facebook_${unique()}`;
    const result = await authService.oauthLogin({
      provider: 'facebook',
      email: `${providerId}@devlog-user.internal`,
      name: 'Facebook User',
      providerId,
      emailVerified: false,
    });

    expect(result.user.facebookId).toBe(providerId);
    expect(result.user.email).toBe(`${providerId}@devlog-user.internal`);
  });

  it('blocks automatic account linking even when Google verifies an email already used by a password account', async () => {
    const user = await createUser(unique());
    const providerId = `google_${unique()}`;

    await expect(authService.oauthLogin({
      provider: 'google',
      email: user.email,
      name: 'Verified Google User',
      providerId,
      emailVerified: true,
    })).rejects.toMatchObject({ statusCode: 409, code: 'OAUTH_ACCOUNT_LINK_REQUIRED' });

    const unchanged = await User.findById(user._id);
    expect(unchanged.googleId).toBeUndefined();
  });

  it('preserves access to an author\'s own scheduled article and to published articles', async () => {
    const author = await createUser(unique());
    const reader = await createUser(unique());
    const scheduledPost = await createPost(author, 'scheduled');
    const publishedPost = await createPost(author, 'published');

    await expect(recordReading(author._id, scheduledPost._id)).resolves.toBeTruthy();
    await expect(recordReading(reader._id, publishedPost._id)).resolves.toBeTruthy();
  });
});

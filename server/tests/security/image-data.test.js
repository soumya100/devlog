const {parseImageData,ImageValidationError}=require('../../src/services/imageData');
const {uploadImage}=require('../../src/controllers/uploadController');
const png=Buffer.from([137,80,78,71,13,10,26,10]);
const data=(type,bytes)=>'data:'+type+';base64,'+bytes.toString('base64');

describe('Upload validation before storage',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  test.each([
    ['image/jpeg',Buffer.from([255,216,255]),'.jpg'],
    ['image/png',png,'.png'],
    ['image/webp',Buffer.from('RIFF0000WEBP'),'.webp'],
    ['image/gif',Buffer.from('GIF89a'),'.gif'],
  ])('parses %s only with matching magic bytes',(type,bytes,extension)=>{
    expect(parseImageData(data(type,bytes))).toEqual({buffer:bytes,mimeType:type,extension});
  });
  test.each([
    [null,400],
    [{},400],
    ['data:image/svg+xml;base64,PHN2Zz4=',415],
    ['data:image/png;base64,!',415],
    ['data:image/png;base64,A',413],
    ['data:image/png;base64,'+png.toString('base64')+'\n',415],
    ['data:image/png;base64,'+png.toString('base64').replace(/=+$/,''),415],
    [data('image/jpeg',png),415],
    [data('image/png',Buffer.concat([png,Buffer.alloc(5*1024*1024)])),413],
  ])('rejects invalid input before storage (case %#)',async(value,status)=>{
    try { parseImageData(value); throw new Error('Expected validation failure'); }
    catch(error){ expect(error).toBeInstanceOf(ImageValidationError); expect(error.statusCode).toBe(status); }
    const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);
    const res={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
    const next=vi.fn();
    await uploadImage({body:{dataUrl:value}},res,next);
    expect(res.statusCode).toBe(status);
    expect(res.body.success).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});

describe('Local upload database boundary', () => {
  const LocalImage = require('../../src/models/LocalImage');
  const env = require('../../src/config/env');
  const request = require('supertest');
  const app = require('../../src/app');

  function response() {
    return {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
  }

  test('stores and serves validated raster bytes under random server-generated names', async () => {
    const previousNodeEnv = env.NODE_ENV;
    try {
      env.NODE_ENV = 'test';
      const formats = [
        ['image/jpeg', Buffer.from([255,216,255]), 'jpg'],
        ['image/png', png, 'png'],
        ['image/webp', Buffer.from('RIFF0000WEBP'), 'webp'],
        ['image/gif', Buffer.from('GIF89a'), 'gif'],
      ];
      const names = [];
      for (const [type, bytes, extension] of formats) {
        const res = response();
        const next = vi.fn();
        await uploadImage({ body: { dataUrl: data(type, bytes), filename: '../../outside.txt', path: '../outside.txt' } }, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(201);
        expect(res.body.data.url).toMatch(/^\/uploads\/[a-f0-9]{36}\.(jpg|png|webp|gif)$/);
        const name = res.body.data.url.split('/').pop();
        expect(name.endsWith('.' + extension)).toBe(true);
        const stored = await LocalImage.findOne({ name });
        expect(Buffer.from(stored.bytes)).toEqual(bytes);
        const delivered = await request(app).get(res.body.data.url);
        expect(delivered.status).toBe(200);
        expect(delivered.headers['content-type']).toContain(type);
        expect(delivered.headers['x-content-type-options']).toBe('nosniff');
        expect(delivered.body).toEqual(bytes);
        names.push(name);
      }
      expect(await LocalImage.countDocuments()).toBe(formats.length);
      expect(new Set(names).size).toBe(formats.length);
    } finally { env.NODE_ENV = previousNodeEnv; }
  });

  test('rejects path-like MIME values without creating an image', async () => {
    for (const type of ['image/png/../../file', 'image/../png', 'image/png%2f..', 'image/png;name=outside.txt']) {
      const res = response();
      const next = vi.fn();
      await uploadImage({ body: { dataUrl: data(type, png) } }, res, next);
      expect(res.statusCode).toBe(415);
      expect(next).not.toHaveBeenCalled();
    }
    expect(await LocalImage.countDocuments()).toBe(0);
    expect((await request(app).get('/uploads/not-an-image.html')).status).toBe(404);
  });
});

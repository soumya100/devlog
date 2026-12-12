const mongoose = require('mongoose');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const env = require('../../src/config/env');
const Post = require('../../src/models/Post');
const CoverAsset = require('../../src/models/CoverAsset');
const { createPost, updatePost } = require('../../src/services/postService');
const { releaseCover, cleanupDueCovers } = require('../../src/services/coverMedia');
const { destroyCloudinaryImage } = require('../../src/services/imageStorage');

const png = 'data:image/png;base64,' + Buffer.from([137,80,78,71,13,10,26,10]).toString('base64');
const original = { NODE_ENV:env.NODE_ENV,CLOUDINARY_CLOUD_NAME:env.CLOUDINARY_CLOUD_NAME,CLOUDINARY_API_KEY:env.CLOUDINARY_API_KEY,CLOUDINARY_API_SECRET:env.CLOUDINARY_API_SECRET };

describe('managed cover lifecycle', () => {
  beforeEach(() => {
    Object.assign(env,{NODE_ENV:'production',CLOUDINARY_CLOUD_NAME:'test-cloud',CLOUDINARY_API_KEY:'test-api-key',CLOUDINARY_API_SECRET:'test-api-secret'});
  });
  afterEach(() => {
    Object.assign(env,original);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  function mockProvider() {
    vi.spyOn(https,'request').mockImplementation((_options, callback) => {
      const req=new EventEmitter();
      req.end=()=>{
        const res=new EventEmitter();
        Object.assign(res,{statusCode:206,headers:{'content-type':'image/png'},destroy:vi.fn()});
        callback(res);
      };
      return req;
    });
    const provider=vi.fn(async(url,options)=>{
      if(url.endsWith('/image/destroy')) return {ok:true,json:async()=>({result:'ok'})};
      const public_id=options.body.get('public_id');
      return {ok:true,json:async()=>({public_id,version:1,format:'png',type:'upload',resource_type:'image',secure_url:'https://res.cloudinary.com/test-cloud/image/upload/v1/'+public_id+'.png'})};
    });
    vi.stubGlobal('fetch',provider);
    return provider;
  }
  test('creates a managed cover only during article submission, then destroys it after removal saves',async()=>{
    const owner=new mongoose.Types.ObjectId();
    const provider=mockProvider();
    const created=await createPost({title:'Managed cover article',content:'A sufficiently long article body.',coverDataUrl:png,authorId:owner});
    expect(provider).toHaveBeenCalledTimes(1);
    const asset=await CoverAsset.findOne({url:created.coverImage,owner});
    expect(asset).not.toBeNull();
    await updatePost(created._id,{coverImage:''},{_id:owner});
    expect((await Post.findById(created._id)).coverImage).toBe('');
    expect(provider).toHaveBeenCalledTimes(2);
    const [url,options]=provider.mock.calls[1];
    expect(url).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/destroy');
    expect(options.body.get('public_id')).toBe(asset.publicId);
    expect(options.body.get('invalidate')).toBe('true');
    expect(await CoverAsset.findById(asset._id)).toBeNull();
  });
  test('rejects unauthorized changes before upload and protects shared or unmanaged images',async()=>{
    const owner=new mongoose.Types.ObjectId(), other=new mongoose.Types.ObjectId();
    const provider=mockProvider();
    const created=await createPost({title:'Shared cover article',content:'An article with a shared image.',coverDataUrl:png,authorId:owner});
    await expect(updatePost(created._id,{coverDataUrl:png},{_id:other})).rejects.toMatchObject({statusCode:403});
    await releaseCover(created.coverImage,other);
    await releaseCover('https://res.cloudinary.com/test-cloud/image/upload/v1/blog-platform/'+'a'.repeat(36)+'.png',owner);
    await Post.create({title:'Second article',slug:'second-shared-cover',content:'This other article uses the image.',author:other,coverImage:created.coverImage});
    await updatePost(created._id,{coverImage:''},{_id:owner});
    expect(provider).toHaveBeenCalledTimes(1);
    expect(await CoverAsset.exists({url:created.coverImage,owner})).toBeTruthy();
  });
  test('failed cloud deletion retains the cleanup record for retry',async()=>{
    const owner=new mongoose.Types.ObjectId(), provider=mockProvider();
    const created=await createPost({title:'Retry cleanup article',content:'Article content for cleanup testing.',coverDataUrl:png,authorId:owner});
    provider.mockResolvedValueOnce({ok:false,json:async()=>({result:'error'})});
    await updatePost(created._id,{coverImage:''},{_id:owner});
    const asset=await CoverAsset.findOne({url:created.coverImage});
    expect(asset.cleanupAfter).toBeInstanceOf(Date);
    await CoverAsset.updateOne({_id:asset._id},{$set:{cleanupAfter:new Date(0)}});
    await cleanupDueCovers();
    expect(await CoverAsset.findById(asset._id)).toBeNull();
  });
  test('destroy never sends an arbitrary public ID or another cloud',async()=>{
    const provider=mockProvider();
    expect(await destroyCloudinaryImage('another-cloud','blog-platform/'+'a'.repeat(36))).toBe(false);
    expect(await destroyCloudinaryImage('test-cloud','../another-asset')).toBe(false);
    expect(provider).not.toHaveBeenCalled();
  });
});

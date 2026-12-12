const request=require('supertest');
const app=require('../../src/app');
const User=require('../../src/models/User');
const Post=require('../../src/models/Post');
const Mention=require('../../src/models/Mention');
const {generateAccessToken}=require('../../src/utils/jwt');
const {USER_STATUS}=require('../../src/constants/roles');

describe('Public profiles and mention suggestions',()=>{
  let author,reader,token,post;
  beforeEach(async()=>{
    author=await User.create({username:'Alice_dev',email:'alice@profile.test',password:'Password123!',bio:'Public bio'});
    reader=await User.create({username:'reader_dev',email:'reader@profile.test',password:'Password123!'});
    await User.create({username:'Alice_disabled',email:'disabled@profile.test',password:'Password123!',status:USER_STATUS.DEACTIVATED});
    token=generateAccessToken(reader);
    const base={title:'Profile test article',content:'This is a profile test article.',author:author._id};
    [post]=await Post.create([{...base,slug:'public-profile-post'},{...base,slug:'scheduled-profile-post',status:'scheduled'},{...base,slug:'deleted-profile-post',isDeleted:true}]);
  });
  test('suggestions require login, return active matches only and omit private fields',async()=>{
    expect((await request(app).get('/api/v1/users/suggestions?q=Al')).status).toBe(401);
    const result=await request(app).get('/api/v1/users/suggestions?q=Al').set('Authorization','Bearer '+token);
    expect(result.status).toBe(200);
    expect(result.body.data).toEqual([{_id:String(author._id),username:'Alice_dev',avatar:''}]);
    expect((await request(app).get('/api/v1/users/suggestions?q=reader').set('Authorization','Bearer '+token)).body.data).toEqual([]);
  });
  test.each(['q=%24ne','q%5B%24ne%5D=x','q=Al&q=Al','q=A'])('rejects malformed search: %s',async(query)=>{
    const res=await request(app).get('/api/v1/users/suggestions?'+query).set('Authorization','Bearer '+token);
    expect(res.status).toBe(400);
  });
  test('public profile exposes only public fields and published articles',async()=>{
    const result=await request(app).get('/api/v1/users/profile/Alice_dev');
    expect(result.status).toBe(200);
    expect(Object.keys(result.body.data.user).sort()).toEqual(['_id','avatar','bio','createdAt','username','displayName','headline','location','website','coverPhoto'].sort());
    expect(result.body.data.articles.map(item=>item.slug)).toEqual(['public-profile-post']);
    expect(result.body.data.stats.articles).toBe(1);
    expect(result.body.data.articles[0].content).toBeUndefined();
    expect((await request(app).get('/api/v1/users/profile/Alice_disabled')).status).toBe(404);
  });
  test('follow changes are reflected in profile follower counts',async()=>{
    const endpoint='/api/v1/community/authors/'+author._id+'/follow';
    const profile='/api/v1/users/profile/Alice_dev';
    expect((await request(app).post(endpoint).set('Authorization','Bearer '+token).send({})).body.data.following).toBe(true);
    expect((await request(app).get(profile)).body.data.stats.followers).toBe(1);
    expect((await request(app).post(endpoint).set('Authorization','Bearer '+token).send({})).body.data.following).toBe(false);
    expect((await request(app).get(profile)).body.data.stats.followers).toBe(0);
  });
  test('profile details are optional, validated and only editable by the owner',async()=>{
    const details={displayName:'Reader Name',headline:'Engineer',location:'Kolkata',website:'https://example.com/',bio:'My public description'};
    const response=await request(app).patch('/api/v1/auth/profile').set('Authorization','Bearer '+token).send({...details,role:'ADMIN',userId:String(author._id)});
    expect(response.status).toBe(200);
    const own=await request(app).get('/api/v1/users/profile/reader_dev');
    expect(own.body.data.user).toMatchObject(details);
    expect((await request(app).get('/api/v1/users/profile/Alice_dev')).body.data.user.displayName).toBe('');
    expect((await request(app).patch('/api/v1/auth/profile').set('Authorization','Bearer '+token).send({website:'javascript:alert(1)'})).status).toBe(400);
    expect((await request(app).patch('/api/v1/auth/profile').set('Authorization','Bearer '+token).send({displayName:'x'.repeat(81)})).status).toBe(400);
  });
  test('profile media is authenticated, validated and persisted together',async()=>{
    const path='/api/v1/auth/profile';
    const data='data:image/png;base64,'+Buffer.from([137,80,78,71,13,10,26,10]).toString('base64');
    expect((await request(app).patch(path).send({avatarDataUrl:data})).status).toBe(401);
    const patch={avatarDataUrl:data,coverPhotoDataUrl:data,bio:'Both saved'};
    const saved=await request(app).patch(path).set('Authorization','Bearer '+token).send(patch);
    expect(saved.status).toBe(200);
    const {avatar,coverPhoto,bio}=saved.body.data.user;
    expect(avatar).toMatch(/^\/uploads\/[a-f0-9]{36}\.png$/);
    expect(coverPhoto).toMatch(/^\/uploads\/[a-f0-9]{36}\.png$/);
    expect(bio).toBe('Both saved');
    const invalid=await request(app).patch(path).set('Authorization','Bearer '+token).send({avatarDataUrl:data,coverPhotoDataUrl:'invalid'});
    expect(invalid.status).toBe(415);
    const persisted=await request(app).get('/api/v1/users/profile/reader_dev');
    expect(persisted.body.data.user).toMatchObject({avatar,coverPhoto,bio});
  });
  test('owners can set and remove a stored profile banner, but cannot use arbitrary remote URLs',async()=>{
    const path='/api/v1/auth/profile';
    const coverPhoto='/uploads/profile-banner.png';
    expect((await request(app).patch(path).send({coverPhoto})).status).toBe(401);
    const saved=await request(app).patch(path).set('Authorization','Bearer '+token).send({coverPhoto});
    expect(saved.status).toBe(200);
    expect((await request(app).get('/api/v1/users/profile/reader_dev')).body.data.user.coverPhoto).toBe(coverPhoto);
    for(const invalid of ['javascript:alert(1)','https://untrusted.example/banner.png','/uploads/../secret.png','data:image/png;base64,abc']){
      expect((await request(app).patch(path).set('Authorization','Bearer '+token).send({coverPhoto:invalid})).status).toBe(400);
    }
    expect((await request(app).patch(path).set('Authorization','Bearer '+token).send({coverPhoto:''})).status).toBe(200);
    expect((await request(app).get('/api/v1/users/profile/reader_dev')).body.data.user.coverPhoto).toBe('');
  });
  test('private connection lists show only the signed-in owner’s active connections',async()=>{
    const Follow=require('../../src/models/AuthorFollow');
    await Follow.create([{follower:reader._id,author:author._id},{follower:author._id,author:reader._id}]);
    const disabled=await User.findOne({username:'Alice_disabled'});
    await Follow.create({follower:disabled._id,author:reader._id});
    const endpoint='/api/v1/users/me/connections/';
    expect((await request(app).get(endpoint+'followers')).status).toBe(401);
    for(const direction of ['followers','following']){
      const result=await request(app).get(endpoint+direction).set('Authorization','Bearer '+token);
      expect(result.status).toBe(200);
      expect(result.body.data.pagination.total).toBe(1);
      expect(result.body.data.people[0]).toMatchObject({username:'Alice_dev'});
      expect(result.body.data.people[0].email).toBeUndefined();
    }
    expect((await request(app).get(endpoint+'followers?page=-1').set('Authorization','Bearer '+token)).status).toBe(400);
  });
  test('exact selected mixed-case mentions notify once and emails do not count',async()=>{
    const endpoint='/api/v1/posts/'+post._id+'/comments';
    const first=await request(app).post(endpoint).set('Authorization','Bearer '+token).send({content:'Hello @Alice_dev and @Alice_dev'});
    expect(first.status).toBe(201);
    expect(await Mention.countDocuments({recipient:author._id,comment:first.body.data._id})).toBe(1);
    const second=await request(app).post(endpoint).set('Authorization','Bearer '+token).send({content:'Email: person@Alice_dev.test'});
    expect(second.status).toBe(201);
    expect(await Mention.countDocuments({recipient:author._id,comment:second.body.data._id})).toBe(0);
  });
});

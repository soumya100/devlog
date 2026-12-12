import apiClient from '../api/client';
const token='a'.repeat(64);
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
describe('CSRF-aware API requests',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  test('unsafe requests obtain a token before sending credentials and mutations',async()=>{
    const mock=vi.fn().mockResolvedValueOnce(response({data:{csrfToken:token}})).mockResolvedValueOnce(response({success:true}));
    vi.stubGlobal('fetch',mock);
    await apiClient.patch('/auth/profile',{bio:'hello'});
    expect(mock.mock.calls[0][0]).toMatch(/\/auth\/csrf$/);
    expect(mock.mock.calls[0][1]).toMatchObject({credentials:'include',cache:'no-store'});
    expect(mock.mock.calls[1][1]).toMatchObject({method:'PATCH',credentials:'include',headers:{'X-CSRF-Token':token}});
  });
  test('retries only a CSRF rejection with a newly issued token',async()=>{
    const fresh='b'.repeat(64);
    const mock=vi.fn().mockResolvedValueOnce(response({data:{csrfToken:token}})).mockResolvedValueOnce(response({error:{code:'CSRF_TOKEN_INVALID'}},403)).mockResolvedValueOnce(response({data:{csrfToken:fresh}})).mockResolvedValueOnce(response({success:true}));
    vi.stubGlobal('fetch',mock);
    await apiClient.post('/auth/logout',{});
    expect(mock).toHaveBeenCalledTimes(4);
    expect(mock.mock.calls[3][1].headers['X-CSRF-Token']).toBe(fresh);
  });
  test('missing bootstrap token prevents mutation',async()=>{
    const mock=vi.fn().mockResolvedValueOnce(response({data:{}}));vi.stubGlobal('fetch',mock);
    await expect(apiClient.post('/auth/login',{})).rejects.toMatchObject({code:'CSRF_INIT_FAILED'});
    expect(mock).toHaveBeenCalledOnce();
  });
});

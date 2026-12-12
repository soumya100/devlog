// Operator-only maintenance. No HTTP endpoint and no automatic production mutation.
const env=require('../config/env');
const {frameCount,incomingTransformation}=require('../services/mediaOptimization');
const {verifyPublicDelivery}=require('../services/publicImageDelivery');
const FORMATS={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'};
const MAX_BYTES=5*1024*1024;
function assertConfig(){
 if(env.NODE_ENV!=='production'||!/^[A-Za-z0-9_-]{1,128}$/.test(env.CLOUDINARY_CLOUD_NAME)||!env.CLOUDINARY_API_KEY||!env.CLOUDINARY_API_SECRET)throw new Error('Use production mode and configured Cloudinary credentials');
}
function assetPath(asset,cloud){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(cloud)||!asset||asset.resource_type!=='image'||asset.type!=='upload'||!/^blog-platform\/[a-f0-9]{36}$/.test(asset.public_id)||!Object.hasOwn(FORMATS,asset.format)||!Number.isSafeInteger(asset.version)||asset.version<1)return null;
 const path='/'+cloud+'/image/upload/v'+asset.version+'/'+asset.public_id+'.'+asset.format;
 return asset.secure_url==='https://res.cloudinary.com'+path?path:null;
}
const authorization=()=>({Authorization:'Basic '+Buffer.from(env.CLOUDINARY_API_KEY+':'+env.CLOUDINARY_API_SECRET).toString('base64')});
async function api(endpoint,options={}){
 const response=await fetch('https://api.cloudinary.com/v1_1/'+env.CLOUDINARY_CLOUD_NAME+endpoint,{...options,headers:authorization(),redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw new Error('Cloudinary maintenance request rejected: HTTP '+response.status);
 return response.json();
}
async function readImage(path,mime){
 const response=await fetch('https://res.cloudinary.com'+path,{redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok||response.headers.get('content-type')?.split(';')[0]!==mime||!response.body)throw new Error('Image verification failed');
 const reader=response.body.getReader();let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BYTES)throw new Error('Image exceeds migration byte limit');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return Buffer.concat(chunks,size);
}
async function migrateAsset(asset,apply){
 const path=assetPath(asset,env.CLOUDINARY_CLOUD_NAME);
 if(!path||!Number.isSafeInteger(asset.bytes)||asset.bytes<1||asset.bytes>MAX_BYTES)return {status:'skipped',reason:'outside managed scope or size limit'};
 if(asset.tags?.includes('devlog-optimized-v1'))return {status:'skipped',reason:'already optimized'};
 if(!apply)return {status:'candidate',bytes:asset.bytes,format:asset.format};
 const mime=FORMATS[asset.format];
 const original=await readImage(path,mime);
 const frames=frameCount(original,mime);
 const transformation=incomingTransformation(original,mime);
 if(!transformation||!frames)return {status:'skipped',reason:'animation exceeds synchronous limits'};
 // Explicit format preserves existing versioned URL extensions.
 const optimizedPath=path.replace('/image/upload/','/image/upload/'+transformation+'/f_'+asset.format+'/');
 const candidate=await readImage(optimizedPath,mime);
 if(frameCount(candidate,mime)!==frames)return {status:'skipped',reason:'frame count differs'};
 if(candidate.length>=original.length)return {status:'skipped',reason:'original is smaller'};
 // Recheck version immediately before mutation. Run only with writes paused,
 // and with a separately verified original backup (see runbook).
 const fresh=await api('/resources/image/upload/'+encodeURIComponent(asset.public_id)+'?tags=true&context=true&metadata=true');
 if(fresh.version!==asset.version||fresh.asset_id!==asset.asset_id)return {status:'skipped',reason:'asset changed'};
 if(Object.keys(fresh.context||{}).length||Object.keys(fresh.metadata||{}).length||fresh.access_control?.length||fresh.moderation?.length||fresh.access_mode==='authenticated')return {status:'skipped',reason:'custom metadata or access policy requires manual review'};
 const form=new FormData();
 form.append('file',new Blob([candidate],{type:mime}),'optimized.'+asset.format);
 form.append('public_id',asset.public_id);
 form.append('overwrite','true');
 form.append('invalidate','true');
 form.append('format',asset.format);
 const tags=Array.isArray(fresh.tags)?fresh.tags.filter(x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x)):[];
 // Preserve all tags; do not silently discard nonstandard tags.
 if(tags.length!==(fresh.tags||[]).length)throw new Error('Asset has tags requiring manual migration');
 form.append('tags',[...new Set([...tags,'devlog-optimized-v1'])].join(','));
 const result=await api('/image/upload',{method:'POST',body:form});
 const newPath=assetPath(result,env.CLOUDINARY_CLOUD_NAME);
 if(!newPath||result.public_id!==asset.public_id||result.format!==asset.format||!Number.isSafeInteger(result.bytes)||result.bytes>=original.length||!await verifyPublicDelivery('https://res.cloudinary.com'+newPath))throw new Error('Post-migration verification failed; stop and restore from backup');
 if(!await verifyPublicDelivery('https://res.cloudinary.com'+path))throw new Error('Original URL verification failed; stop and restore from backup');
 return {status:'optimized',before:original.length,after:result.bytes};
}
async function main(){
 assertConfig();
 const args=process.argv.slice(2);
 const apply=args.includes('--apply');
 if(apply&&!args.includes('--confirm-backup'))throw new Error('Apply requires --confirm-backup after verifying external backup and pausing media writes');
 const raw=args.find(x=>x.startsWith('--limit='))?.slice(8)||'20';
 const limit=Number(raw);
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error('Limit must be 1–100');
 let cursor=args.find(x=>x.startsWith('--cursor='))?.slice(9),seen=0;
 do{
  const query=new URLSearchParams({prefix:'blog-platform/',max_results:String(Math.min(100,limit-seen)),tags:'true'});
  if(cursor)query.set('next_cursor',cursor);
  const page=await api('/resources/image/upload?'+query.toString());
  for(const asset of page.resources||[]){
   if(seen>=limit)break;seen++;
   const result=await migrateAsset(asset,apply);
   console.log(JSON.stringify({publicId:/^blog-platform\/[a-f0-9]{36}$/.test(asset.public_id)?asset.public_id:'outside-scope',...result}));
  }
  cursor=page.next_cursor;
 }while(cursor&&seen<limit);
 console.log(JSON.stringify({mode:apply?'apply':'inventory',examined:seen,hasMore:Boolean(cursor),nextCursor:cursor||null}));
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={assetPath};

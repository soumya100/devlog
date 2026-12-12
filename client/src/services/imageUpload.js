import apiClient, { API_BASE_URL } from '../api/client';
export const IMAGE_ACCEPT='image/jpeg,image/png,image/webp,image/gif';
export const MAX_IMAGE_BYTES=5*1024*1024;
export function validateImageFile(file){
  if(!file||!IMAGE_ACCEPT.split(',').includes(file.type))throw new Error('Choose a JPEG, PNG, WebP or GIF image.');
  if(!file.size||file.size>MAX_IMAGE_BYTES)throw new Error('Choose a nonempty image no larger than 5 MB.');
}
export function resolveUploadedImage(value,{relative=false}={}){
  if(typeof value!=='string'||!value||value.length>500)throw new Error('Invalid image URL returned by storage.');
  if(/^\/uploads\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)$/i.test(value)){
    // A production build must not publish URLs from ephemeral server storage.
    if(import.meta.env.PROD)throw new Error('Image storage is misconfigured. The server returned a temporary upload URL. Please retry after persistent storage is restored.');
    if(relative)return value;
    const base=new URL(API_BASE_URL,window.location.origin);
    // Local Vite proxies /uploads; absolute API deployments use their own origin.
    return new URL(value,base.origin).href;
  }
  const url=new URL(value);
  if(url.protocol!=='https:'||url.hostname!=='res.cloudinary.com'||url.username||url.password||url.port)throw new Error('Invalid image URL returned by storage.');
  if(!/^\/[A-Za-z0-9_-]+\/image\/upload\//.test(url.pathname)||url.search||url.hash||/\/s--[^/]+--\//.test(url.pathname))throw new Error('Storage returned a restricted image URL. Please upload again.');
  return url.href;
}
// Inspect container metadata without decoding frames. Keep animation intact.
function canOptimize(file,dataUrl){
  if(file.type==='image/gif')return false;
  if(file.type==='image/jpeg')return true;
  try{
    const bytes=Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',')+1)),ch=>ch.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    const textAt=(offset,length)=>String.fromCharCode(...bytes.subarray(offset,offset+length));
    if(file.type==='image/png'){
      if(bytes.length<8||textAt(1,3)!=='PNG')return false;
      for(let i=8;i+12<=bytes.length;){
        const size=view.getUint32(i),type=textAt(i+4,4);
        if(type==='acTL'||type==='fcTL'||type==='fdAT')return false;
        if(size>bytes.length-i-12)return false;
        if(type==='IEND')return true;
        i+=size+12;
      }
      return false;
    }
    if(file.type==='image/webp'){
      if(bytes.length<20||textAt(0,4)!=='RIFF'||textAt(8,4)!=='WEBP')return false;
      const limit=view.getUint32(4,true)+8;
      if(limit!==bytes.length)return false;
      for(let i=12;i+8<=limit;){
        const type=textAt(i,4),size=view.getUint32(i+4,true);
        if(size>limit-i-8)return false;
        if(type==='ANIM'||type==='ANMF'||(type==='VP8X'&&size>0&&(bytes[i+8]&2)))return false;
        i+=8+size+(size%2);
      }
      return true;
    }
  }catch { /* Unknown containers are kept intact. */ }
  return false;
}
export async function prepareImageData(file,{maxDimension=1920,quality=0.86,cropSquare=false}={}){
  validateImageFile(file);
  let dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('Could not read selected image.'));
    reader.onabort=()=>reject(new Error('Image read cancelled.'));
    reader.readAsDataURL(file);
  });
  if(canOptimize(file,dataUrl)&&typeof createImageBitmap==='function'){
    let bitmap;
    try{
      bitmap=await createImageBitmap(file);
      const sourceWidth=cropSquare?Math.min(bitmap.width,bitmap.height):bitmap.width;
      const sourceHeight=cropSquare?sourceWidth:bitmap.height;
      const scale=Math.min(1,maxDimension/Math.max(sourceWidth,sourceHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(sourceWidth*scale));
      canvas.height=Math.max(1,Math.round(sourceHeight*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('Image processing unavailable.');
      if(cropSquare)ctx.drawImage(bitmap,(bitmap.width-sourceWidth)/2,(bitmap.height-sourceHeight)/2,sourceWidth,sourceHeight,0,0,canvas.width,canvas.height);
      else ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      // WebP preserves transparency and is natively decoded by modern browsers.
      // Keep the original if the encoder is unavailable or compression grows it.
      const candidates=[canvas.toDataURL('image/webp',quality),canvas.toDataURL(file.type,Math.min(0.92,quality+0.02))];
      for(const optimized of candidates){
        if(/^data:image\/(?:webp|jpeg|png);base64,/.test(optimized)&&optimized.length<dataUrl.length)dataUrl=optimized;
      }
    }catch {
      // Optimization is optional: browsers may fail to decode or allocate a canvas.
      // The original bounded file still goes through server-side format validation.
    }finally{bitmap?.close?.();}
  }
  return dataUrl;
}
export async function uploadImage(file,{relative=false,...compression}={}){
  const dataUrl=await prepareImageData(file,compression);
  const result=await apiClient.post('/uploads/image',{dataUrl});
  return resolveUploadedImage(result.data?.url,{relative});
}

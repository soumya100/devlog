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
export async function prepareImageData(file,{maxDimension=1920}={}){
  validateImageFile(file);
  let dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('Could not read selected image.'));
    reader.onabort=()=>reject(new Error('Image read cancelled.'));
    reader.readAsDataURL(file);
  });
  // Preserve animation in GIF and potentially animated WebP files.
  if(['image/jpeg','image/png'].includes(file.type)&&typeof createImageBitmap==='function'){
    let bitmap;
    try{
      bitmap=await createImageBitmap(file);
      const scale=Math.min(1,maxDimension/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');
      if(!ctx)throw new Error('Image processing unavailable.');
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      // WebP preserves transparency and is natively decoded by modern browsers.
      // Keep the original if the encoder is unavailable or compression grows it.
      const candidates=[canvas.toDataURL('image/webp',0.86),canvas.toDataURL(file.type,0.88)];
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
export async function uploadImage(file,{relative=false,maxDimension=1920}={}){
  const dataUrl=await prepareImageData(file,{maxDimension});
  const result=await apiClient.post('/uploads/image',{dataUrl});
  return resolveUploadedImage(result.data?.url,{relative});
}

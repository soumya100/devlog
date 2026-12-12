// Creates and deletes one isolated random test asset using the deployed service's
// existing credentials and upload implementation. No existing user asset is touched.
const env=require('../config/env');
const {storeImage,destroyCloudinaryImage}=require('../services/imageStorage');
const {verifyPublicDelivery}=require('../services/publicImageDelivery');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAYAAADwdn+XAAAAGElEQVR4nGPUqDjxn4ECwESJ5lEDBosBAOxQAneCudvdAAAAAElFTkSuQmCC';
async function main(){
 if(env.NODE_ENV!=='production'||!env.CLOUDINARY_API_KEY||!env.CLOUDINARY_API_SECRET||!/^[A-Za-z0-9_-]{1,128}$/.test(env.CLOUDINARY_CLOUD_NAME))throw new Error('Production Cloudinary configuration required');
 let asset;
 try{
  asset=await storeImage(png,{purpose:'article',managedCover:true});
  if(!asset.publicId||!await verifyPublicDelivery(asset.url))throw new Error('Upload delivery failed');
  console.log('PASS: production upload and anonymous CDN delivery');
 }finally{
  if(asset?.publicId){
   if(!await destroyCloudinaryImage(asset.cloud,asset.publicId))throw new Error('Smoke cleanup failed: '+asset.publicId);
   const response=await fetch('https://api.cloudinary.com/v1_1/'+env.CLOUDINARY_CLOUD_NAME+'/resources/image/upload/'+asset.publicId,{headers:{Authorization:'Basic '+Buffer.from(env.CLOUDINARY_API_KEY+':'+env.CLOUDINARY_API_SECRET).toString('base64')},redirect:'error',signal:AbortSignal.timeout(10000)});
   if(response.status!==404)throw new Error('Deletion verification did not return HTTP 404: '+asset.publicId);
   console.log('PASS: Cloudinary destroy and Admin API absence verified');
  }
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

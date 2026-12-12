// Read only bounded container metadata; do not decode or expand image pixels on Render.
// A null result means the animation structure is uncertain. Keep those bytes
// intact rather than risk losing frames in a synchronous provider transform.
function frameCount(buffer, mime) {
  if (mime === 'image/jpeg') return 1;
  if (mime === 'image/png') {
    for (let i=8; i+12<=buffer.length;) {
      const size=buffer.readUInt32BE(i),type=buffer.toString('ascii',i+4,i+8);
      if(size>buffer.length-i-12)return null;
      if(type==='acTL')return size===8 ? buffer.readUInt32BE(i+8)||null : null;
      if(type==='IEND')break;
      i+=size+12;
    }
    return 1;
  }
  if (mime === 'image/webp') {
    let frames=0,animated=false;
    for(let i=12;i+8<=buffer.length;){
      const type=buffer.toString('ascii',i,i+4),size=buffer.readUInt32LE(i+4);
      if(size>buffer.length-i-8)return null;
      if(type==='VP8X'&&size>0&&(buffer[i+8]&2))animated=true;
      if(type==='ANIM')animated=true;
      if(type==='ANMF'){animated=true;frames++;}
      i+=8+size+(size%2);
    }
    return animated ? frames||null : 1;
  }
  if(mime!=='image/gif'||buffer.length<13)return null;
  let i=13,frames=0;
  if(buffer[10]&128)i+=3*(1<<((buffer[10]&7)+1));
  const skipBlocks=()=>{
    while(i<buffer.length){const size=buffer[i++];if(!size)return true;if(size>buffer.length-i)return false;i+=size;}
    return false;
  };
  while(i<buffer.length){
    const block=buffer[i++];
    if(block===0x3b)return frames||null;
    if(block===0x21){if(i>=buffer.length)return null;i++;if(!skipBlocks())return null;}
    else if(block===0x2c){
      if(i+9>buffer.length)return null;
      const packed=buffer[i+8];i+=9;
      if(packed&128)i+=3*(1<<((packed&7)+1));
      if(i>=buffer.length)return null;
      i++;if(!skipBlocks())return null;
      frames++;
    }else return null;
  }
  return null;
}
function incomingTransformation(buffer,mime,purpose='article'){
  const frames=frameCount(buffer,mime);
  // Cloudinary's synchronous animation limit is 100 frames. No silent truncation.
  if(frames===null||frames>100)return null;
  const size=purpose==='avatar'?512:purpose==='profileCover'?1600:1920;
  const base='c_limit,h_'+size+',w_'+size+',q_'+(frames>1?'70':'auto:good');
  if(mime==='image/gif')return base+',fl_lossy';
  if(frames>1&&mime==='image/webp')return base+',fl_awebp';
  if(frames>1&&mime==='image/png')return base+',fl_apng';
  return base;
}
module.exports={frameCount,incomingTransformation};

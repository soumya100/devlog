const { frameCount,incomingTransformation }=require('../../src/services/mediaOptimization');
function gif(n){
 const header=Buffer.from('47494638396101000100800000000000ffffff','hex');
 const frame=Buffer.from('2c0000000001000100000202440100','hex');
 return Buffer.concat([header,...Array.from({length:n},()=>frame),Buffer.from([0x3b])]);
}
describe('Provider-side image optimization',()=>{
 test('applies profile and article bounds independently of browser compression',()=>{
  expect(incomingTransformation(Buffer.from([255,216,255]),'image/jpeg','avatar')).toBe('c_limit,h_512,w_512,q_auto:good');
  expect(incomingTransformation(Buffer.from([255,216,255]),'image/jpeg','profileCover')).toBe('c_limit,h_1600,w_1600,q_auto:good');
  expect(incomingTransformation(Buffer.from([255,216,255]),'image/jpeg')).toBe('c_limit,h_1920,w_1920,q_auto:good');
 });
 test('optimizes short GIFs and never truncates long or unknown GIFs',()=>{
  expect(frameCount(gif(2),'image/gif')).toBe(2);
  expect(incomingTransformation(gif(2),'image/gif')).toBe('c_limit,h_1920,w_1920,q_70,fl_lossy');
  expect(frameCount(gif(101),'image/gif')).toBe(101);
  expect(incomingTransformation(gif(101),'image/gif')).toBeNull();
  expect(incomingTransformation(Buffer.from('GIF89a'),'image/gif')).toBeNull();
 });
 test('requests animated output for APNG and animated WebP',()=>{
  const apng=Buffer.from('89504e470d0a1a0a000000086163544c000000020000000000000000','hex');
  const webp=Buffer.from('524946462400000057454250414e494d06000000000000000000414e4d4600000000414e4d4600000000','hex');
  expect(incomingTransformation(apng,'image/png')).toContain('fl_apng');
  expect(frameCount(webp,'image/webp')).toBe(2);
  expect(incomingTransformation(webp,'image/webp')).toContain('fl_awebp');
 });
});

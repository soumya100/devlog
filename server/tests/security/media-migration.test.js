const {assetPath}=require('../../src/scripts/migrateMedia');
describe('Migration ownership scope',()=>{
 const cloud='test-cloud',id='blog-platform/'+'a'.repeat(36),version=1;
 const asset={resource_type:'image',type:'upload',public_id:id,version,format:'png',secure_url:'https://res.cloudinary.com/'+cloud+'/image/upload/v1/'+id+'.png'};
 test('accepts only exact canonical app-owned image URLs',()=>{
  expect(assetPath(asset,cloud)).toBe('/'+cloud+'/image/upload/v1/'+id+'.png');
 });
 test.each([
  {public_id:'another-app/'+'a'.repeat(36)}, {public_id:'../other'},
  {format:'svg'}, {type:'authenticated'}, {resource_type:'raw'},
  {secure_url:'https://example.com/image.png'}, {version:0},
 ])('rejects unrelated or unverified assets: %j',patch=>expect(assetPath({...asset,...patch},cloud)).toBeNull());
 test('rejects an invalid cloud name',()=>expect(assetPath(asset,'../other')).toBeNull());
});

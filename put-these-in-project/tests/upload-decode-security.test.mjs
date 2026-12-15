import {test} from 'node:test';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';import sharp from 'sharp';import {uploadImage} from '../lib/storage.mjs';
const tid='11111111-1111-4111-8111-111111111111';
const animated=Buffer.from('R0lGODlhCgAHAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQADAAAACwAAAAACgAHAAAIEAABCBxIsKDBgwgTKlxIMCAAIfkEARIAAQAsAAAAAAoABwCBAAD/AAAAAAAAAAAACBAAAQgcSLCgwYMIEypcSDAgADs=','base64');
function body(type,buf){return {tenantId:tid,kind:'item',filename:'test',contentType:type,dataBase64:buf.toString('base64')}}
test('fully decodes and sanitizes supported formats, preserving GIF animation',async()=>{
 const oldFetch=globalThis.fetch,oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY,oldBucket=process.env.SUPABASE_STORAGE_BUCKET;let uploaded;
 process.env.SUPABASE_URL='https://image-storage.example.test';process.env.SUPABASE_SERVICE_ROLE_KEY='local-fake-key';process.env.SUPABASE_STORAGE_BUCKET='lahza';globalThis.fetch=async(url,opt)=>{uploaded=Buffer.from(opt.body);return new Response('',{status:200})};
 try{for(const [type,format] of [['image/jpeg','jpeg'],['image/png','png'],['image/webp','webp'],['image/gif','gif']]){
  const input=type==='image/gif'?animated:await sharp({create:{width:12,height:8,channels:3,background:'red'}}).toFormat(format).withMetadata().toBuffer();
  const withTrailer=Buffer.concat([input,Buffer.from('<script>attacker trailing bytes</script>')]);
  const r=await uploadImage(body(type,withTrailer));assert(r.url.startsWith('https://image-storage.example.test/'));assert(!uploaded.includes(Buffer.from('attacker trailing bytes')));
  const info=await sharp(uploaded,{animated:true}).metadata();assert.equal(info.format,format);assert.equal(info.exif,undefined);if(type==='image/gif'){assert.equal(info.pages,2);assert.deepEqual(info.delay,[120,180])}
 }}finally{globalThis.fetch=oldFetch;for(const [k,v] of Object.entries({SUPABASE_URL:oldUrl,SUPABASE_SERVICE_ROLE_KEY:oldKey,SUPABASE_STORAGE_BUCKET:oldBucket}))if(v===undefined)delete process.env[k];else process.env[k]=v}
});
test('rejects fake headers, truncated images, wrong type and excessive dimensions',async()=>{
 const img=await sharp({create:{width:8,height:8,channels:3,background:'blue'}}).png().toBuffer();
 for(const input of [img.subarray(0,8),img.subarray(0,25),Buffer.concat([img.subarray(0,8),Buffer.from('not an image')])])await assert.rejects(()=>uploadImage(body('image/png',input)),e=>e.status===422 && e.code==='invalid_image');
 await assert.rejects(()=>uploadImage(body('image/jpeg',img)),e=>e.status===422&&e.code==='invalid_image');
 const huge=await sharp({create:{width:4097,height:1,channels:3,background:'red'}}).png().toBuffer();await assert.rejects(()=>uploadImage(body('image/png',huge)),e=>e.status===422&&e.code==='invalid_image');
 const bomb=await sharp({create:{width:4096,height:4000,channels:3,background:'red'}}).png().toBuffer();assert(bomb.length<512*1024);await assert.rejects(()=>uploadImage(body('image/png',bomb)),e=>e.status===422&&e.code==='invalid_image');
 const frames=await readFile(new URL('./fixtures/too-many-frames.gif',import.meta.url));assert.equal((await sharp(frames,{animated:true}).metadata()).pages,41);await assert.rejects(()=>uploadImage(body('image/gif',frames)),e=>e.status===422&&e.code==='invalid_image');
});

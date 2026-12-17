import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const html=readFileSync(new URL('../public/signup.html',import.meta.url),'utf8');
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
function page(fetch){return new JSDOM(html,{url:'https://lahza.example/signup.html',runScripts:'dangerously',beforeParse(window){window.fetch=(url,options={})=>fetch(String(url),options)}})}
const submit=async(dom,id)=>{
 const form=dom.window.document.getElementById(id);
 assert.equal(typeof form.onsubmit,'function',`${id} submit handler exists`);
 await form.onsubmit({preventDefault(){}});
};

test('signup UI requests a Supabase account, then provisions only after the OTP is submitted',async()=>{
 const calls=[];
 const dom=page(async(url,options)=>{
  calls.push({url,options});
  if(url==='/api/signup/config')return json({url:'https://demo.supabase.co',key:'sb_publishable_test',manager_recovery_enabled:false});
  if(url==='https://demo.supabase.co/auth/v1/signup')return json({user:{id:'12345678-1234-4234-8234-123456789abc',email:'owner@example.test'}});
  if(url==='https://demo.supabase.co/auth/v1/resend')return json({});
  if(url==='/api/owner/provision')return json({venue:{id:'venue-id',slug:'lz-cafe'},credentials:{manager:{username:'manager',secret:'manager-once'},cashier:{username:'cashier',secret:'cashier-once'},kitchen:{username:'kitchen',secret:'kitchen-once'}}},201);
  throw new Error(`Unexpected request ${url}`);
 });
 try{
  const d=dom.window.document;
  for(const [id,value] of [['fullName','أحمد علي'],['phone','010-1234-5678'],['email','owner@example.test'],['ownerPassword','twelve-characters-password'],['ownerPasswordConfirm','twelve-characters-password']])d.getElementById(id).value=value;
  await submit(dom,'request');
  assert.equal(d.getElementById('request').hidden,true);assert.equal(d.getElementById('verify').hidden,false);
  await d.getElementById('resendCode').onclick();
  assert.deepEqual(JSON.parse(calls.find(x=>x.url.endsWith('/auth/v1/resend')).options.body),{type:'signup',email:'owner@example.test'});
  assert.equal(d.getElementById('sent').textContent,'بعتنالك كود جديد على الإيميل');
  const signup=JSON.parse(calls.find(x=>x.url.endsWith('/auth/v1/signup')).options.body);
  assert.equal(signup.email,'owner@example.test');assert.equal(signup.data.full_name,'أحمد علي');
  d.getElementById('code').value='482913';
  await submit(dom,'verify');
  const provision=calls.find(x=>x.url==='/api/owner/provision');
  assert.equal(provision.options.method,'POST');
  assert.deepEqual(JSON.parse(provision.options.body),{full_name:'أحمد علي',phone:'01012345678',email:'owner@example.test',code:'482913'});
  assert(!calls.some(x=>x.url==='https://demo.supabase.co/auth/v1/verify'),'email OTP is verified by the server-side provisioning endpoint');
  assert.equal(d.getElementById('credentials').hidden,false);
  assert.match(d.getElementById('credentialText').textContent,/manager-once/);
  assert.equal(d.getElementById('managerLink').href,'https://lahza.example/m/lz-cafe');
 }finally{dom.window.close()}
});

test('an authenticated owner with no venue can finish setup through a sign-in OTP',async()=>{
 const calls=[];
 const dom=page(async(url,options)=>{
  calls.push({url,options});
  if(url==='/api/signup/config')return json({url:'https://demo.supabase.co',key:'sb_publishable_test',manager_recovery_enabled:false});
  if(url==='https://demo.supabase.co/auth/v1/token?grant_type=password')return json({access_token:'owner-access-token'});
  if(url==='/api/owner/session')return json({owner:{id:'12345678-1234-4234-8234-123456789abc',email:'owner@example.test'}});
  if(url==='/api/owner/venue')return json({error:'owner_venue_missing'},404);
  if(url==='https://demo.supabase.co/auth/v1/otp')return json({});
  if(url==='/api/owner/provision')return json({venue:{id:'venue-id',slug:'lz-fresh'},credentials:{manager:{username:'manager',secret:'manager-once'}}},201);
  throw new Error(`Unexpected request ${url}`);
 });
 try{
  const d=dom.window.document;d.getElementById('signin').onclick();
  d.getElementById('email').value='owner@example.test';d.getElementById('ownerPassword').value='a-correct-password';
  await submit(dom,'request');
  assert.equal(d.getElementById('finishProfile').hidden,false);
  d.getElementById('finishName').value='Owner Name';d.getElementById('finishPhone').value='01012345678';
  await submit(dom,'finishProfile');
  assert.deepEqual(JSON.parse(calls.find(x=>x.url==='https://demo.supabase.co/auth/v1/otp').options.body),{email:'owner@example.test',create_user:false});
  await d.getElementById('resendCode').onclick();
  assert.equal(calls.filter(x=>x.url==='https://demo.supabase.co/auth/v1/otp').length,2);
  d.getElementById('code').value='482913';await submit(dom,'verify');
  assert.equal(d.getElementById('credentials').hidden,false);
  assert.equal(JSON.parse(calls.find(x=>x.url==='/api/owner/provision').options.body).email,'owner@example.test');
 }finally{dom.window.close()}
});

test('disabled public config keeps registration fail-closed and shows an unavailable state',async()=>{
 const calls=[];const dom=page(async(url,options)=>{calls.push({url,options});return json({error:'onboarding_disabled'},503)});
 try{
  const d=dom.window.document;
  for(const [id,value] of [['fullName','Owner Name'],['phone','01012345678'],['email','owner@example.test'],['ownerPassword','twelve-characters-password'],['ownerPasswordConfirm','twelve-characters-password']])d.getElementById(id).value=value;
  await submit(dom,'request');
  assert.equal(d.getElementById('message').textContent,'التسجيل غير متاح حاليًا');
  assert(calls.every(x=>x.url==='/api/signup/config'));
 }finally{dom.window.close()}
});

test('manager recovery UI follows the explicit server configuration flag',async()=>{
 for(const enabled of [false,true]){
  const dom=page(async(url,options)=>{
   if(url==='/api/signup/config')return json({url:'https://demo.supabase.co',key:'sb_publishable_test',manager_recovery_enabled:enabled});
   if(url==='https://demo.supabase.co/auth/v1/token?grant_type=password')return json({access_token:'owner-access-token'});
   if(url==='/api/owner/session')return json({owner:{id:'12345678-1234-4234-8234-123456789abc',email:'owner@example.test'}});
   if(url==='/api/owner/venue')return json({venue:{slug:'lz-cafe',owner_name:'Owner'}});
   throw new Error(`Unexpected request ${url}`);
  });
  try{
   const d=dom.window.document;d.getElementById('signin').onclick();
   d.getElementById('email').value='owner@example.test';d.getElementById('ownerPassword').value='a-correct-password';
   await submit(dom,'request');
   assert.equal(d.getElementById('returning').hidden,false);
   assert.equal(d.getElementById('recover').hidden,!enabled);
  }finally{dom.window.close()}
 }
});

test('account password recovery verifies a recovery OTP before updating the password',async()=>{
 const calls=[];
 const dom=page(async(url,options)=>{
  calls.push({url,options});
  if(url==='/api/signup/config')return json({url:'https://demo.supabase.co',key:'sb_publishable_test',manager_recovery_enabled:false});
  if(url==='https://demo.supabase.co/auth/v1/recover')return json({});
  if(url==='https://demo.supabase.co/auth/v1/verify')return json({access_token:'one-time-recovery-session'});
  if(url==='https://demo.supabase.co/auth/v1/user'&&options.method==='PUT')return json({user:{id:'12345678-1234-4234-8234-123456789abc'}});
  throw new Error(`Unexpected request ${url}`);
 });
 try{
  const d=dom.window.document;d.getElementById('signin').onclick();
  d.getElementById('email').value='owner@example.test';d.getElementById('forgotPassword').onclick();
  assert.equal(d.getElementById('resetRequest').hidden,false);
  await submit(dom,'resetRequest');
  d.getElementById('resetCode').value='482913';d.getElementById('resetPassword').value='new-password-long-enough';d.getElementById('resetPasswordConfirm').value='new-password-long-enough';
  await submit(dom,'resetVerify');
  const verify=calls.find(x=>x.url==='https://demo.supabase.co/auth/v1/verify');
  assert.deepEqual(JSON.parse(verify.options.body),{type:'recovery',email:'owner@example.test',token:'482913'});
  const update=calls.find(x=>x.url==='https://demo.supabase.co/auth/v1/user');
  assert.equal(update.options.method,'PUT');assert.equal(update.options.headers.Authorization,'Bearer one-time-recovery-session');
  assert.deepEqual(JSON.parse(update.options.body),{password:'new-password-long-enough'});
  assert.equal(d.getElementById('resetPassword').value,'');assert.equal(d.getElementById('resetCode').value,'');
  assert.equal(d.getElementById('request').hidden,false);assert.equal(d.getElementById('resetVerify').hidden,true);
  assert.equal(dom.window.localStorage.length,0);assert.equal(dom.window.sessionStorage.length,0);
 }finally{dom.window.close()}
});

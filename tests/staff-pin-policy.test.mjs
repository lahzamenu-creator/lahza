import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validSecret } from '../lib/staff.mjs';
import { createStaffManagement } from '../lib/staff-management.mjs';

const staffId='12345678-1234-4234-8234-123456789abc';
const request=(body={})=>new Request('https://example.test',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});

test('الكاشير والمطبخ يقبلان أي تركيبة من ستة أرقام؛ القوة لا تمنع الدخول',()=>{
  for(const role of ['cashier','kitchen']){
    for(const pin of ['000000','111111','123456','482913']) assert.equal(validSecret(role,pin),true,`${role}: ${pin}`);
    for(const pin of ['12345','1234567','12a456','']) assert.equal(validSecret(role,pin),false,`${role}: ${pin}`);
  }
  assert.equal(validSecret('manager','password123'),true);
  assert.equal(validSecret('manager','123456'),false);
});

test('المدير يقدر يختار PIN ضعيف من 6 أرقام، ويُفعّل فورًا من غير تغيير إجباري',async()=>{
  const calls=[];
  const c={query:async(sql,args)=>{
    calls.push({sql,args});
    if(sql.startsWith('SELECT'))return{rows:[{id:staffId,role:'kitchen',login:'kitchen',display_name:'مطبخ',active:true,secret_hash:'old-hash'}]};
    return{rows:[]};
  }};
  const h=createStaffManagement(async(ctx,roles,fn)=>fn(c,{id:'manager-id'},'tenant-id'),{
    hash:async()=> 'opaque-hash',verify:async(pin,stored)=>stored==='old-hash' && pin==='old-pin'
  });
  const response=await h.resetPin({params:{id:staffId},request:request({pin:'123456'})});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{login:'kitchen',pin_set:true});
  assert.deepEqual(calls[1].args,['12345678-1234-4234-8234-123456789abc','opaque-hash',false]);
  assert.deepEqual(calls[2].args[3],{role:'kitchen',owner_chosen:true},'التدقيق مايسجلش الـPIN');
});

test('اختيار المدير يرفض غير ستة أرقام بالضبط',async()=>{
  const c={query:async sql=>sql.startsWith('SELECT')?{rows:[{id:staffId,role:'cashier',login:'cashier',active:true,secret_hash:'old'}]}:{rows:[]}};
  const h=createStaffManagement(async(ctx,roles,fn)=>fn(c,{id:'m'},'t'),{hash:async x=>'h:'+x,verify:async()=>false});
  for(const pin of ['12345','1234567','12a456']) await assert.rejects(()=>h.resetPin({params:{id:staffId},request:request({pin})}),e=>e.code==='invalid_pin');
});

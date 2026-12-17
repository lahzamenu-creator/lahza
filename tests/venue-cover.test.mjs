import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM,VirtualConsole} from 'jsdom';
import {imageUrlOrNull} from '../lib/asset-url.mjs';
const tenant='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const env={LAHZA_ENV:'production',SUPABASE_URL:'https://project.supabase.co',SUPABASE_STORAGE_BUCKET:'lahza'};
const cover=`https://project.supabase.co/storage/v1/object/public/lahza/tenants/${tenant}/cover/123456-0123456789abcdef-photo.png`;
test('cover accepts only own uploaded assets',()=>{assert.equal(imageUrlOrNull(cover,'cover_path',tenant,'cover',env),cover);assert.equal(imageUrlOrNull(null,'cover_path',tenant,'cover',env),null);for(const x of [cover.replace(tenant,other),cover.replace('/cover/','/item/'),'javascript:alert(1)',cover+'?x=1'])assert.throws(()=>imageUrlOrNull(x,'cover_path',tenant,'cover',env));});
async function render(path){const html=await readFile(new URL('../public/t.html',import.meta.url),'utf8');const data={restaurant:{name:'مطعم',cover_path:path,color_primary:'#112233',color_accent:'#334455',table_ordering:false,loyalty_visits:5},table:{label:'1',open:false,joined:false},customer:{registered:false},last_order:[],loyalty:null,menu:[]};const dom=new JSDOM(html,{url:'https://lahza.test/t/token',runScripts:'dangerously',virtualConsole:new VirtualConsole(),beforeParse(w){w.fetch=async()=>({ok:true,status:200,json:async()=>data});w.IntersectionObserver=class{observe(){}disconnect(){}};w.localStorage.setItem('lz_nick','عميل')}});for(let i=0;i<80&&!dom.window.document.querySelector('#top h1')?.textContent.includes('مطعم');i++)await new Promise(r=>setTimeout(r,10));return dom;}
test('cover renders, falls back, and refuses unsafe scheme',async()=>{for(const [value,expected] of [[cover,true],[null,false],['javascript:alert(1)',false]]){const dom=await render(value);try{const top=dom.window.document.querySelector('#top');assert.equal(top.classList.contains('has-cover'),expected);assert.equal(!!top.querySelector('.cover-photo'),expected);assert(top.textContent.includes('مطعم'));}finally{dom.window.close()}}});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
test('landing signup opens local signup and language toggle keeps correct link',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'https://staging.example/',runScripts:'dangerously'});
 try {const d=dom.window.document,a=d.querySelector('[data-i18n="signup"]');assert.equal(a.tagName,'A');assert.equal(a.getAttribute('href'),'/signup.html');assert.equal(a.textContent,'سجّل مطعمك');assert(!d.body.textContent.includes('التسجيل قريبًا'));d.querySelector('#language').click();assert.equal(a.textContent,'Register your restaurant');assert.equal(a.getAttribute('href'),'/signup.html');assert.equal(d.documentElement.lang,'en')}finally{dom.window.close()}
});

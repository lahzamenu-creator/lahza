import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('management form has distinct optional English name',()=>{const p=read('public/manager.html');assert.match(p,/اسم الصنف بالإنجليزي \(اختياري\)/);assert.match(p,/name_en: document.getElementById\('ieNameEn-'/);for(const m of p.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))if(m[1].trim())new vm.Script(m[1])});
test('migration leaves existing names untouched and defaults to empty',()=>{const m=read('db/migrations/0014_menu_item_english_name.sql');assert.match(m,/DEFAULT ''/);assert.doesNotMatch(m,/UPDATE app\.menu_items/i)});

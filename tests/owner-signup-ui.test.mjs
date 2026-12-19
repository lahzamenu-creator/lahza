import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL(`../public/${name}`,import.meta.url),'utf8');

test('public inquiry page gathers only venue details and builds a WhatsApp draft, never signs up',()=>{
 const html=read('signup.html');
 assert.match(html,/https:\/\/wa\.me\/201063197397\?text=/);
 assert.match(html,/اسم الكافيه أو المطعم/);assert.match(html,/نوع المكان/);assert.match(html,/المدينة/);
 assert.match(html,/اسم المكان: \$\{venue\}/);assert.match(html,/نوع المكان: \$\{kindText\}/);assert.match(html,/المدينة: \$\{city\}/);
 assert.doesNotMatch(html,/auth\/v1\/signup|api\/owner\/provision|ownerPassword|one-time-code/);
 assert.match(html,/مفيش حساب هيتعمل/);
});

test('legacy owner page supports existing-account sign-in only and contains no signup request',()=>{
 const html=read('owner-login.html');
 assert.match(html,/Owner sign in|دخول أصحاب الأماكن/);assert.match(html,/id="loginForm"/);
 assert.doesNotMatch(html,/auth\/v1\/signup|api\/owner\/provision|id="signup"|name="fullName"/);
 assert.match(html,/id="managerLoginForm"/);assert.match(html,/api\/s\/.*\/login/);assert.match(html,/location\.assign\('\/m\/'/);
 assert.match(html,/Need a new account\? Contact us on WhatsApp|حساب جديد؟ تواصل معنا على واتساب/);
});

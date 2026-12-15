import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createInitialCredentials} from '../lib/initial-credentials.mjs';
import {verifySecret} from '../lib/passwords.mjs';
test('unique random temporary credentials are hashed for storage',async()=>{
 const a=await createInitialCredentials(),b=await createInitialCredentials();
 assert.notEqual(a.forOwner.manager.secret,b.forOwner.manager.secret);
 for (const role of ['manager','cashier','kitchen']) {assert.equal(a.forOwner[role].username,role);assert.notEqual(a.forStorage[role],a.forOwner[role].secret);assert.equal(await verifySecret(a.forOwner[role].secret,a.forStorage[role]),true);}
 for(const role of ['cashier','kitchen'])assert.match(a.forOwner[role].secret,/^[1-9][0-9]{5}$/);
});

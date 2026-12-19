import {randomBytes} from 'node:crypto';
const bytes=randomBytes(24),alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0,out='';
for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>bits)&31];value&=(1<<bits)-1}}
if(bits)out+=alphabet[(value<<(5-bits))&31];
console.log(out);
console.error('Store this Base32 secret in a password manager and add it to an authenticator app. Never commit or share it.');

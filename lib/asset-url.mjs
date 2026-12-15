// Images must be created by our upload endpoint for this tenant and purpose.
import {HttpError} from './http.mjs';
export function imageUrlOrNull(value,field,tenantId,kind,env=process.env){
 if(value===undefined)return undefined;
 if(value===null||value==='')return null;
 const fail=()=>{throw new HttpError(422,'invalid_field',{field})};
 if(typeof value!=='string'||value.length>500)return fail();
 const encodedTenant=encodeURIComponent(tenantId), encodedKind=encodeURIComponent(kind);
 const filename='[0-9]+-[0-9a-f]{16}-[a-z0-9._-]+\\.(?:jpg|png|webp|gif)';
 let path;
 if(env.LAHZA_ENV==='local' && value.startsWith('/uploads/')){
   path=value;
   if(!new RegExp(`^/uploads/${encodedTenant}/${encodedKind}/${filename}$`).test(path))return fail();
   return value;
 }
 if(!env.SUPABASE_URL)return fail();
 let root,u;try{root=new URL(env.SUPABASE_URL);u=new URL(value)}catch{return fail()}
 if(root.protocol!=='https:'||root.username||root.password||root.search||root.hash||u.origin!==root.origin||u.username||u.password||u.search||u.hash)return fail();
 const bucket=encodeURIComponent(env.SUPABASE_STORAGE_BUCKET||'lahza');
 const prefix=root.pathname.replace(/\/$/,'')+'/storage/v1/object/public/'+bucket+'/tenants/'+encodedTenant+'/'+encodedKind+'/';
 if(!u.pathname.startsWith(prefix)||!new RegExp('^'+filename+'$').test(u.pathname.slice(prefix.length)))return fail();
 return value;
}
export function httpsUrlOrNull(v,field){
 if(v===undefined)return undefined;if(v===null||v==='')return null;
 const fail=()=>{throw new HttpError(422,'invalid_field',{field})};
 if(typeof v!=='string'||v.length>500||v!==v.trim()||/[\u0000-\u0020\u007f\\]/.test(v)||!v.startsWith('https://'))return fail();
 let u;try{u=new URL(v)}catch{return fail()}
 if(u.protocol!=='https:'||!u.hostname||u.username||u.password)return fail();
 return v;
}

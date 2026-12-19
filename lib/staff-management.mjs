import { randomInt } from 'node:crypto';
import { HttpError, json, readJson } from './http.mjs';
import { uuid, text } from './validate.mjs';
import { hashSecret, verifySecret } from './passwords.mjs';

export function makeSafePin(next = randomInt) {
  for (let tries=0; tries<100; tries++) {
    const pin=String(next(100000,1000000));
    if (/^[1-9]\d{5}$/.test(pin) && !/^(\d)\1{5}$/.test(pin) && !['123456','654321'].includes(pin)) return pin;
  }
  throw new Error('unable to generate staff PIN');
}
export function createStaffManagement(asStaff, {hash=hashSecret,pin=makeSafePin,verify=verifySecret}={}) {
  if(typeof asStaff!=='function') throw new TypeError('asStaff required');
  const manager=['manager'];
  const find = async (c,id) => (await c.query("SELECT id, role, display_name, login, active, secret_hash FROM app.staff_users WHERE id=$1 AND role IN ('cashier','kitchen') FOR UPDATE",[id])).rows[0];
  return {
    async list(ctx) {
      return asStaff(ctx, manager, async c => {
        const rows=(await c.query("SELECT id,role,display_name,login,active,must_change_secret FROM app.staff_users WHERE role IN ('cashier','kitchen') ORDER BY role,login,id")).rows;
        return json(200,{staff:rows});
      });
    },
    async create(ctx) {
      const body=await readJson(ctx.request);
      const role=body.role;
      if(!['cashier','kitchen'].includes(role))throw new HttpError(422,'invalid_role');
      const displayName=text(body.display_name,'display_name',1,60);
      const login=text(body.login,'login',3,40).toLowerCase();
      if(!/^[a-z0-9._-]{3,40}$/.test(login))throw new HttpError(422,'invalid_field',{field:'login'});
      const ownerChosen=body.pin!==undefined;
      let secret=ownerChosen?body.pin:'';
      if(ownerChosen&&(typeof secret!=='string'||!/^\d{6}$/.test(secret)))throw new HttpError(422,'invalid_pin');
      return asStaff(ctx,manager,async(c,actor,tenantId)=>{
        if(!ownerChosen)secret=pin();
        const secretHash=await hash(secret);
        const staff=(await c.query('INSERT INTO app.staff_users(tenant_id,role,display_name,login,secret_hash,must_change_secret) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,role,display_name,login,active,must_change_secret',[tenantId,role,displayName,login,secretHash,!ownerChosen])).rows[0];
        await c.query("INSERT INTO app.audit_log(tenant_id,staff_id,action,entity,entity_id,details) VALUES($1,$2,'staff.create','staff',$3,$4)",[tenantId,actor.id,staff.id,{role,owner_chosen:ownerChosen}]);
        return json(201,{staff,...(!ownerChosen?{temporary_pin:secret}:{pin_set:true})});
      });
    },
    async update(ctx) {
      const id=uuid(ctx.params.id,'staff_id');const body=await readJson(ctx.request);
      return asStaff(ctx, manager, async (c,actor,tenantId) => {
        const old=await find(c,id);if(!old)throw new HttpError(404,'staff_not_found');
        const login=body.login===undefined?old.login:text(body.login,'login',3,40).toLowerCase();
        const displayName=body.display_name===undefined?old.display_name:text(body.display_name,'display_name',1,60);
        if(!/^[a-z0-9._-]{3,40}$/.test(login))throw new HttpError(422,'invalid_field',{field:'login'});
        const row=(await c.query('UPDATE app.staff_users SET login=$2,display_name=$3 WHERE id=$1 RETURNING id,role,display_name,login,active,must_change_secret',[id,login,displayName])).rows[0];
        await c.query("INSERT INTO app.audit_log (tenant_id,staff_id,action,entity,entity_id,details) VALUES ($1,$2,'staff.profile_update','staff',$3,$4)",[tenantId,actor.id,id,{changed_login:old.login!==login,changed_name:old.display_name!==displayName}]);
        return json(200,{staff:row});
      });
    },
    async resetPin(ctx) {
      const id=uuid(ctx.params.id,'staff_id');const body=await readJson(ctx.request);
      return asStaff(ctx, manager, async (c,actor,tenantId) => {
        const old=await find(c,id);if(!old || !old.active)throw new HttpError(404,'staff_not_found');
        const ownerChosen = body.pin !== undefined;
        let secret = ownerChosen ? body.pin : '';
        if (ownerChosen && (typeof secret !== 'string' || !/^[0-9]{6}$/.test(secret))) throw new HttpError(422,'invalid_pin');
        if (!ownerChosen) {
          for(let i=0;i<5;i++){const candidate=pin();if(!(await verify(candidate,old.secret_hash))){secret=candidate;break}}
          if(!secret)throw new HttpError(503,'pin_generation_failed');
        } else if (await verify(secret,old.secret_hash)) throw new HttpError(422,'same_secret');
        const newHash=await hash(secret);
        // يختار المدير PIN بنفسه؟ يبقى جاهز للدخول فورًا. المؤقت المولّد يطلب تغييره.
        await c.query('UPDATE app.staff_users SET secret_hash=$2,must_change_secret=$3 WHERE id=$1',[id,newHash,!ownerChosen]);
        await c.query("INSERT INTO app.audit_log (tenant_id,staff_id,action,entity,entity_id,details) VALUES ($1,$2,'staff.pin_reset','staff',$3,$4)",[tenantId,actor.id,id,{role:old.role,owner_chosen:ownerChosen}]);
        return ownerChosen ? json(200,{login:old.login,pin_set:true}) : json(200,{login:old.login,temporary_pin:secret});
      });
    }
  };
}

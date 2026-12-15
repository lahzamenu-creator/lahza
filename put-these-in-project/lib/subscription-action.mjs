import { HttpError } from './http.mjs';
import { uuid } from './validate.mjs';
const allowed=new Set(['renew_3_months','renew_12_months','add_days','suspend','reactivate']);
export function validateSubscriptionAction(body) {
  if(!body || typeof body!=='object' || Array.isArray(body) || !allowed.has(body.action)) throw new HttpError(422,'invalid_action');
  const requestId=uuid(body.request_id,'request_id');
  if(body.action==='add_days') {
    if(!Number.isInteger(body.days) || body.days<1 || body.days>3650) throw new HttpError(422,'invalid_days');
    return {action:body.action,requestId,days:body.days};
  }
  if(body.days!==undefined && body.days!==null) throw new HttpError(422,'invalid_days');
  return {action:body.action,requestId,days:null};
}

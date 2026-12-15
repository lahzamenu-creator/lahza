// For server-side venue provisioning only. Never log or persist plaintext secrets.
import { randomBytes } from 'node:crypto';
import { makeSafePin } from './staff-management.mjs';
import { hashSecret } from './passwords.mjs';
export async function createInitialCredentials() {
  const managerPassword=randomBytes(18).toString('base64url');
  const cashierPin=makeSafePin();
  let kitchenPin;
  for(let i=0;i<5;i++){const candidate=makeSafePin();if(candidate!==cashierPin){kitchenPin=candidate;break}}
  if(!kitchenPin)throw new Error('unable to generate distinct PINs');
  const [managerHash,cashierHash,kitchenHash]=await Promise.all([hashSecret(managerPassword),hashSecret(cashierPin),hashSecret(kitchenPin)]);
  return {
    forOwner:{manager:{username:'manager',secret:managerPassword},cashier:{username:'cashier',secret:cashierPin},kitchen:{username:'kitchen',secret:kitchenPin}},
    forStorage:{manager:managerHash,cashier:cashierHash,kitchen:kitchenHash}
  };
}

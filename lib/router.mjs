// الراوتر: Request (web standard) → Response. نفس الكود بيشتغل على Vercel وفي الاختبارات.
import { HttpError, json, parseCookies } from './http.mjs';
import * as customer from './customer.mjs';
import * as staff from './staff.mjs';
import * as platform from './platform.mjs';
import * as manager from './manager.mjs';
import * as menuImport from './menu-import.mjs';
import { ownerSession, ownerPublicConfig } from './owner-auth.mjs';
import * as ownerRuntime from './owner-runtime.mjs';
import {scopeFor,protectPublicRequest} from './public-request-limit.mjs';

const TOKEN = '(?<token>[A-Za-z0-9_-]{22})';
const SLUG = '(?<slug>[a-z0-9][a-z0-9-]{1,38}[a-z0-9])';
const ID = '(?<id>[0-9a-fA-F-]{36})';

const routes = [
  ['GET', '/api/owner/session', ownerSession],
  ['GET', '/api/owner/venue', ownerRuntime.ownerVenue],
  ['POST', '/api/owner/provision', ownerRuntime.provisionVenue],
  ['POST', '/api/owner/invite/accept', platform.acceptManualInvite],
  ['POST', '/api/owner/recover-manager/code', ownerRuntime.startManagerRecovery],
  ['POST', '/api/owner/recover-manager', ownerRuntime.recoverManager],
  ['GET', '/api/signup/config', ownerPublicConfig],
  ['POST',  '/api/p/login',                             platform.login],
  ['POST',  '/api/p/logout',                            platform.logout],
  ['GET',   '/api/p/me',                                platform.me],
  ['POST',  '/api/p/secret',                            platform.changeSecret],
  ['GET',   '/api/p/tenants',                           platform.listTenants],
  ['GET',   '/api/p/clients',                           platform.listClients],
  ['POST',  '/api/p/clients/manual',                    platform.createManualClient],
  ['POST',  `/api/p/clients/${ID}/invite`,               platform.reissueManualInvite],
  ['GET',   '/api/p/incomplete-signups',                platform.incompleteSignups],
  ['POST',  `/api/p/clients/${ID}/subscription`,        platform.subscriptionAction],
  ['DELETE',`/api/p/clients/${ID}`,                    platform.deleteClient],
  ['GET',   '/api/p/billing/summary',                  platform.billingSummary],
  ['GET',   '/api/p/billing/settings',                  platform.billingSettings],
  ['PATCH', '/api/p/billing/settings',                  platform.updateBillingSettings],
  ['GET',   `/api/p/billing/clients/${ID}`,             platform.clientBilling],
  ['POST',  `/api/p/billing/clients/${ID}/invoices`,    platform.createBillingInvoice],
  ['POST',  '/api/p/billing/payments',                  platform.recordBillingPayment],
  ['POST',  '/api/p/tenants',                           platform.createTenant],
  ['GET',   `/api/t/${TOKEN}`,                         customer.menu],
  ['GET',   `/api/t/${TOKEN}/table-status`,            customer.tableStatus],
  ['POST',  `/api/t/${TOKEN}/visit`,                   customer.tableVisit],
  ['POST',  `/api/t/${TOKEN}/join`,                    customer.join],
  ['POST',  `/api/t/${TOKEN}/orders`,                  customer.placeOrder],
  ['POST',  `/api/t/${TOKEN}/takeaway`,               customer.placeTakeaway],
  ['GET',   `/api/t/${TOKEN}/takeaway`,               customer.takeawayOrders],
  ['GET',   `/api/t/${TOKEN}/session`,                 customer.session],
  ['POST',  `/api/t/${TOKEN}/calls`,                   customer.call],
  ['POST',  `/api/t/${TOKEN}/customer`,                customer.registerCustomer],

  ['POST',  `/api/s/${SLUG}/login`,                    staff.login],
  ['POST',  `/api/s/${SLUG}/logout`,                   staff.logout],
  ['GET',   `/api/s/${SLUG}/me`,                       staff.me],
  ['POST',  `/api/s/${SLUG}/secret`,                   staff.changeSecret],
  ['GET',   `/api/s/${SLUG}/floor`,                    staff.floor],
  ['POST',  `/api/s/${SLUG}/tables/${ID}/open`,        staff.openTable],
  ['POST',  `/api/s/${SLUG}/calls/${ID}/done`,         staff.callDone],
  ['GET',   `/api/s/${SLUG}/orders`,                   staff.liveOrders],
  ['PATCH', `/api/s/${SLUG}/orders/${ID}`,             staff.updateOrder],
  ['POST',  `/api/s/${SLUG}/counter-orders`,           staff.counterOrder],
  ['POST',  `/api/s/${SLUG}/counter-orders/${ID}/pay`, staff.payOrder],
  ['POST',  `/api/s/${SLUG}/orders/${ID}/pay`,         staff.payOrder],
  ['GET',   `/api/s/${SLUG}/orders/${ID}/receipt`,     staff.receiptRecovery],
  ['GET',   `/api/s/${SLUG}/sessions/${ID}/receipt`,   staff.receiptRecovery],
  ['GET',   `/api/s/${SLUG}/sessions/${ID}/orders`,    staff.sessionOrders],
  ['POST',  `/api/s/${SLUG}/sessions/${ID}/close`,     staff.closeSession],
  ['POST',  `/api/s/${SLUG}/sessions/${ID}/new-code`,  staff.newCode],
  ['GET',   `/api/s/${SLUG}/menu`,                     staff.staffMenu],
  ['PATCH', `/api/s/${SLUG}/items/${ID}/visibility`,  staff.staffItemVisibility],

  ['GET',   `/api/s/${SLUG}/manager-customers`,        manager.listCustomers],
  ['GET',   `/api/s/${SLUG}/manager-customers/${ID}`,  manager.customerDetail],
  ['GET',   `/api/s/${SLUG}/dashboard`,                manager.dashboard],
  ['GET',   `/api/s/${SLUG}/dashboard-export`,         manager.dashboardExport],
  ['GET',   `/api/s/${SLUG}/dashboard-orders`,         manager.dashboardOrders],
  ['GET',   `/api/s/${SLUG}/subscription-notice`,      manager.subscriptionNotice],
  ['GET',   `/api/s/${SLUG}/manager-staff`,            manager.staffManagement.list],
  ['POST',  `/api/s/${SLUG}/manager-staff`,            manager.staffManagement.create],
  ['PATCH', `/api/s/${SLUG}/manager-staff/${ID}`,      manager.staffManagement.update],
  ['POST',  `/api/s/${SLUG}/manager-staff/${ID}/pin`,  manager.staffManagement.resetPin],
  ['GET',   `/api/s/${SLUG}/settings`,                 manager.getSettings],
  ['PATCH', `/api/s/${SLUG}/settings`,                 manager.updateSettings],
  ['POST',  `/api/s/${SLUG}/upload`,                   manager.upload],

  ['GET',    `/api/s/${SLUG}/manager-tables`,           manager.listTables],
  ['POST',   `/api/s/${SLUG}/manager-tables`,           manager.createTable],
  ['PATCH',  `/api/s/${SLUG}/manager-tables/${ID}`,     manager.renameTable],
  ['POST',   `/api/s/${SLUG}/manager-tables/${ID}/active`, manager.setTableActive],

  ['GET',    `/api/s/${SLUG}/menu-admin`,               manager.getMenuAdmin],

  ['GET',    `/api/s/${SLUG}/menu-imports`,             menuImport.listDrafts],
  ['POST',   `/api/s/${SLUG}/menu-imports`,             menuImport.createDraft],
  ['PATCH',  `/api/s/${SLUG}/menu-imports/${ID}`,       menuImport.updateDraft],
  ['POST',   `/api/s/${SLUG}/menu-imports/${ID}/approve`, menuImport.approveDraft],
  ['DELETE', `/api/s/${SLUG}/menu-imports/${ID}`,       menuImport.discardDraft],
  ['GET',    `/api/s/${SLUG}/menu-import-status`,       menuImport.importStatus],
  ['POST',   `/api/s/${SLUG}/categories`,               manager.createCategory],
  ['PATCH',  `/api/s/${SLUG}/categories/${ID}`,         manager.updateCategory],
  ['DELETE', `/api/s/${SLUG}/categories/${ID}`,         manager.deleteCategory],
  ['POST',   `/api/s/${SLUG}/items`,                    manager.createItem],
  ['PATCH',  `/api/s/${SLUG}/items/${ID}`,              manager.updateItem],
  // حفظ واحد للصنف + المجموعات + الاختيارات (شاشة واحدة، زرار حفظ واحد).
  ['POST',   `/api/s/${SLUG}/items/${ID}/save`,         manager.saveItemFull],
  ['DELETE', `/api/s/${SLUG}/items/${ID}`,              manager.deleteItem],
  ['POST',   `/api/s/${SLUG}/items/${ID}/groups`,       manager.createOptionGroup],
  ['PATCH',  `/api/s/${SLUG}/groups/${ID}`,             manager.updateOptionGroup],
  ['DELETE', `/api/s/${SLUG}/groups/${ID}`,             manager.deleteOptionGroup],
  ['POST',   `/api/s/${SLUG}/groups/${ID}/options`,     manager.createOption],
  ['PATCH',  `/api/s/${SLUG}/options/${ID}`,            manager.updateOption],
  ['DELETE', `/api/s/${SLUG}/options/${ID}`,            manager.deleteOption],
].map(([method, pattern, fn]) => ({ method, re: new RegExp(`^${pattern}$`), fn }));

export async function handle(request) {
  const url = new URL(request.url);
  if (!['GET','HEAD','OPTIONS'].includes(request.method)) {
    const origin=request.headers.get('origin');
    const site=request.headers.get('sec-fetch-site');
    if (site==='cross-site' || (origin!==null && origin!==url.origin)) return json(403,{error:'cross_origin_forbidden'});
  }
  let pathMatched = false;
  for (const r of routes) {
    const m = url.pathname.match(r.re);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== request.method) continue;
    try {
      const scope=scopeFor(request.method,url.pathname);
      if(scope)await protectPublicRequest(request,scope);
      return await r.fn({ request, url, params: m.groups ?? {}, cookies: parseCookies(request) });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.code, ...(e.extra ? { details: e.extra } : {}) });
      // أخطاء الداتابيز المتوقعة لو عدّت من الفحص (سباق بين طلبين مثلاً)
      if (e?.code === '23505') return json(409, { error: 'conflict' });
      if (e?.code === '23503') return json(409, { error: 'in_use' });
      if (e?.code === '23514' || e?.code === '22P02') return json(422, { error: 'invalid_data' });
      // Paths may contain QR tokens and errors may contain SQL, secrets or provider responses.
      // في الإنتاج: رسالة عامة بس (مفيش تسريب). محليًا/CI: تفاصيل تساعدنا نلاقي السبب.
      if (process.env.VERCEL === '1') {
        console.error('[lahza] unhandled request', request.method, 'internal_error');
      } else {
        console.error('[lahza] unhandled request', request.method, e?.name || 'Error', e?.code || '-', String(e?.message || e).slice(0, 300));
        if (e?.stack) console.error(String(e.stack).split('\n').slice(0, 6).join('\n'));
      }
      return json(500, { error: 'server_error' });
    }
  }
  return json(pathMatched ? 405 : 404, { error: pathMatched ? 'method_not_allowed' : 'not_found' });
}

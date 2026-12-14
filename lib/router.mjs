// الراوتر: Request (web standard) → Response. نفس الكود بيشتغل على Vercel وفي الاختبارات.
import { HttpError, json, parseCookies } from './http.mjs';
import * as customer from './customer.mjs';
import * as staff from './staff.mjs';
import * as platform from './platform.mjs';
import * as manager from './manager.mjs';

const TOKEN = '(?<token>[A-Za-z0-9_-]{22})';
const SLUG = '(?<slug>[a-z0-9][a-z0-9-]{1,38}[a-z0-9])';
const ID = '(?<id>[0-9a-fA-F-]{36})';

const routes = [
  ['POST',  '/api/p/login',                             platform.login],
  ['GET',   '/api/p/tenants',                           platform.listTenants],
  ['POST',  '/api/p/tenants',                           platform.createTenant],
  ['GET',   `/api/t/${TOKEN}`,                         customer.menu],
  ['GET',   `/api/t/${TOKEN}/table-status`,            customer.tableStatus],
  ['POST',  `/api/t/${TOKEN}/visit`,                   customer.tableVisit],
  ['POST',  `/api/t/${TOKEN}/join`,                    customer.join],
  ['POST',  `/api/t/${TOKEN}/orders`,                  customer.placeOrder],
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
  ['POST',  `/api/s/${SLUG}/sessions/${ID}/close`,     staff.closeSession],
  ['POST',  `/api/s/${SLUG}/sessions/${ID}/new-code`,  staff.newCode],
  ['GET',   `/api/s/${SLUG}/menu`,                     staff.staffMenu],

  ['GET',   `/api/s/${SLUG}/dashboard`,                manager.dashboard],
  ['GET',   `/api/s/${SLUG}/dashboard-export`,         manager.dashboardExport],
  ['GET',   `/api/s/${SLUG}/dashboard-orders`,         manager.dashboardOrders],
  ['GET',   `/api/s/${SLUG}/settings`,                 manager.getSettings],
  ['PATCH', `/api/s/${SLUG}/settings`,                 manager.updateSettings],
  ['POST',  `/api/s/${SLUG}/upload`,                   manager.upload],

  ['GET',    `/api/s/${SLUG}/manager-tables`,           manager.listTables],
  ['POST',   `/api/s/${SLUG}/manager-tables`,           manager.createTable],
  ['PATCH',  `/api/s/${SLUG}/manager-tables/${ID}`,     manager.renameTable],
  ['POST',   `/api/s/${SLUG}/manager-tables/${ID}/active`, manager.setTableActive],

  ['GET',    `/api/s/${SLUG}/menu-admin`,               manager.getMenuAdmin],
  ['POST',   `/api/s/${SLUG}/categories`,               manager.createCategory],
  ['PATCH',  `/api/s/${SLUG}/categories/${ID}`,         manager.updateCategory],
  ['DELETE', `/api/s/${SLUG}/categories/${ID}`,         manager.deleteCategory],
  ['POST',   `/api/s/${SLUG}/items`,                    manager.createItem],
  ['PATCH',  `/api/s/${SLUG}/items/${ID}`,              manager.updateItem],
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
  let pathMatched = false;
  for (const r of routes) {
    const m = url.pathname.match(r.re);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== request.method) continue;
    try {
      return await r.fn({ request, url, params: m.groups ?? {}, cookies: parseCookies(request) });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.code, ...(e.extra ? { details: e.extra } : {}) });
      // أخطاء الداتابيز المتوقعة لو عدّت من الفحص (سباق بين طلبين مثلاً)
      if (e?.code === '23505') return json(409, { error: 'conflict' });
      if (e?.code === '23503') return json(409, { error: 'in_use' });
      if (e?.code === '23514' || e?.code === '22P02') return json(422, { error: 'invalid_data' });
      console.error('[lahza] unhandled', request.method, url.pathname, e);
      return json(500, { error: 'server_error' });
    }
  }
  return json(pathMatched ? 405 : 404, { error: pathMatched ? 'method_not_allowed' : 'not_found' });
}

// UTF-8 BOM for Excel. Treat all textual cells as untrusted spreadsheet input.
export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@\t\r]/u.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
const formatTime = value => value ? new Intl.DateTimeFormat('sv-SE', {timeZone:'Africa/Cairo', year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value)) : '';
const channel={table:'ترابيزة',counter:'كاونتر',takeaway:'تيك اواي'};
const status={submitted:'جديد',accepted:'اتقبل',preparing:'بيتحضر',ready:'جاهز',served:'اتقدم',cancelled:'ملغي'};
const periodNames={today:'النهارده',yesterday:'امبارح',last_7_days:'آخر 7 أيام',this_month:'الشهر الحالي',last_week:'الأسبوع اللي فات',last_month:'الشهر اللي فات',custom:'فترة محددة'};
import { readyMinutes } from './report-duration.mjs';
// رمز العملة: فاضي (الافتراضي) = الأرقام من غير وحدة عملة، والمدير يقرّر لو عايز «ج.م» أو غيرها.
const cur = (currency) => (currency ? ' ' + currency : '');
export function reportCsv({range,summary,orders,currency}) {
 const slowest=orders.filter(o=>o.status!=='cancelled' && o.elapsed_seconds!=null).reduce((a,o)=>!a || o.elapsed_seconds>a.elapsed_seconds ? o : a,null);
 const lines=[
  ['تقرير لحظة','توقيت القاهرة'],
  ['الفترة',periodNames[range[0]]],
  ...(range[0]==='custom'?[['من',range[1],'إلى',range[2]]]:[]),
  ['طلبات الفترة تشمل الملغي',summary.orders_today],['الطلبات الملغية',summary.cancelled_today],
  ['عدد الفواتير المحصلة',summary.receipts_today],['إجمالي التحصيل'+cur(currency),(Number(summary.collected_piasters)/100).toFixed(2)],
  ['جلسات الترابيزات المفتوحة وقت التصدير',summary.open_tables],
  ['أطول مدة جاهزية بالدقائق',slowest?`${readyMinutes(slowest.elapsed_seconds)} دقيقة`:'غير مسجل'],['معرف أطول طلب',slowest?.id ?? ''],
  ['التحصيل حسب وقت الفاتورة وقد يشمل طلبات خارج الفترة'],[],
  ['معرف الطلب','القناة','الترابيزة','الحالة','وقت الطلب بتوقيت القاهرة','وقت الجاهزية بتوقيت القاهرة','مدة الجاهزية بالدقائق','الأصناف']
 ];
 for(const o of orders) lines.push([o.id,channel[o.channel]||o.channel,o.table_label??'',status[o.status]||o.status,formatTime(o.created_at),formatTime(o.ready_at),o.elapsed_seconds==null?'':String(readyMinutes(o.elapsed_seconds)),(o.items||[]).map(i=>`${i.qty} × ${i.name}`).join(' | ')]);
 return '\ufeff'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

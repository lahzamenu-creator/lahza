import { test } from 'node:test';import assert from 'node:assert/strict';import { csvCell,reportCsv } from '../lib/report-csv.mjs';
test('CSV escapes quotes, unicode, newlines and spreadsheet formula injection',()=>{
 assert.equal(csvCell('=HYPERLINK("url")'),`"'=HYPERLINK(""url"")"`);
 for (const dangerous of ['+1','-1','@evil','  =SUM(1)','\t@evil','\n=1']) assert.ok(csvCell(dangerous).startsWith('"\''),dangerous);
 assert.equal(csvCell('قهوة، "حلو"'), '"قهوة، ""حلو"""');
});
test('report has BOM, summary, period, oldest and most delayed order and Cairo time',()=>{
 const result=reportCsv({range:['custom','2026-01-01','2026-01-02'],summary:{orders_today:1,cancelled_today:0,receipts_today:1,collected_piasters:12345,open_tables:0},orders:[{id:'order-1',status:'ready',channel:'table',table_label:'=1+1',created_at:'2026-01-01T10:00:00Z',ready_at:'2026-01-01T10:05:00Z',elapsed_seconds:300,items:[{qty:1,name:'قهوة'}]}]});
 assert.ok(result.startsWith('\ufeff'));for (const value of ['123.45','order-1','قهوة',"'=1+1",'2026-01-01 12:00:00'])assert.ok(result.includes(value),value);
 // المدة بتظهر بالدقيقة مش بالثانية: 300 ثانية = 5 دقيقة
 assert.ok(result.includes('مدة الجاهزية بالدقائق'),'عمود المدة بالدقائق');
 assert.ok(result.includes('5'),'قيمة المدة بالدقائق');
 assert.ok(!result.includes('بالثواني'),'مفيش ذكر للثواني');
});
test('CSV converts ready duration to minutes with one decimal',()=>{
 const result=reportCsv({range:['today'],summary:{orders_today:2,cancelled_today:0,receipts_today:2,collected_piasters:0,open_tables:0},orders:[
  {id:'a',status:'ready',channel:'table',table_label:'1',created_at:'2026-01-01T10:00:00Z',ready_at:'2026-01-01T10:02:05Z',elapsed_seconds:125,items:[]},
  {id:'b',status:'ready',channel:'takeaway',table_label:'',created_at:'2026-01-01T10:00:00Z',ready_at:'2026-01-01T10:00:23Z',elapsed_seconds:23,items:[]}]});
 assert.ok(result.includes('2.1'),'125 ثانية = 2.1 دقيقة');
 assert.ok(result.includes('0.4'),'23 ثانية = 0.4 دقيقة');
 assert.ok(result.includes('أطول مدة جاهزية بالدقائق'),'مؤشر أطول مدة بالدقائق');
 assert.ok(!result.includes('ثانية'),'مفيش وحدة الثواني');
});

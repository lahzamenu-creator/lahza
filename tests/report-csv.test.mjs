import { test } from 'node:test';import assert from 'node:assert/strict';import { csvCell,reportCsv } from '../lib/report-csv.mjs';
test('CSV escapes quotes, unicode, newlines and spreadsheet formula injection',()=>{
 assert.equal(csvCell('=HYPERLINK("url")'),`"'=HYPERLINK(""url"")"`);
 for (const dangerous of ['+1','-1','@evil','  =SUM(1)','\t@evil','\n=1']) assert.ok(csvCell(dangerous).startsWith('"\''),dangerous);
 assert.equal(csvCell('قهوة، "حلو"'), '"قهوة، ""حلو"""');
});
test('report has BOM, summary, period, oldest and most delayed order and Cairo time',()=>{
 const result=reportCsv({range:['custom','2026-01-01','2026-01-02'],summary:{orders_today:1,cancelled_today:0,receipts_today:1,collected_piasters:12345,open_tables:0},orders:[{id:'order-1',status:'ready',channel:'table',table_label:'=1+1',created_at:'2026-01-01T10:00:00Z',ready_at:'2026-01-01T10:05:00Z',elapsed_seconds:300,items:[{qty:1,name:'قهوة'}]}]});
 assert.ok(result.startsWith('\ufeff'));for (const value of ['123.45','order-1','300','قهوة',"'=1+1",'2026-01-01 12:00:00'])assert.ok(result.includes(value),value);
});

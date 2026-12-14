import {test} from 'node:test';import assert from 'node:assert/strict';import {reportRange,REPORT_BOUNDS} from '../lib/report-range.mjs';
const q=s=>new URLSearchParams(s);
test('presets and default',()=>{assert.deepEqual(reportRange(q('')),['today',null,null]);for(const p of ['today','yesterday','last_week','last_month','last_7_days','this_month'])assert.equal(reportRange(q('period='+p))[0],p)});
test('custom inclusive date range validates calendar and size',()=>{assert.deepEqual(reportRange(q('period=custom&from=2024-02-29&to=2024-03-01')),['custom','2024-02-29','2024-03-01']);for(const s of ['period=custom&from=2023-02-29&to=2023-03-01','period=custom&from=2025-01-02&to=2025-01-01','period=custom&from=2020-01-01&to=2022-01-01','period=bad','period=custom'])assert.throws(()=>reportRange(q(s)));});
test('bounds use Cairo timezone and exclusive next midnight',()=>{assert.match(REPORT_BOUNDS,/Africa\/Cairo/);assert.match(REPORT_BOUNDS,/\$3::date \+ 1/)});

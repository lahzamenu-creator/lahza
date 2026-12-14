import { HttpError } from './http.mjs';
const modes = new Set(['today','yesterday','last_week','last_month','last_7_days','this_month','custom']);
const date = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value && value >= '2000-01-01' && value <= '2100-12-31' ? d : null;
};
export function reportRange(params) {
  const period=params.get('period') ?? 'today';
  if (!modes.has(period)) throw new HttpError(422,'invalid_period');
  if(period !== 'custom') return [period,null,null];
  const from=params.get('from') ?? '', to=params.get('to') ?? '';
  const a=date(from), b=date(to);
  if(!a || !b || b<a || (b-a)/86400000>365) throw new HttpError(422,'invalid_date_range');
  return [period,from,to];
}
// Dates are calendar dates in Cairo. End is exclusive to handle daylight-saving changes.
export const REPORT_BOUNDS = `(SELECT
  (CASE $1::text WHEN 'today' THEN local_day WHEN 'yesterday' THEN local_day - 1
    WHEN 'last_7_days' THEN local_day - 6
    WHEN 'this_month' THEN date_trunc('month', local_day::timestamp)::date
    WHEN 'last_week' THEN (date_trunc('week', local_day::timestamp)::date - 7)
    WHEN 'last_month' THEN (date_trunc('month', local_day::timestamp) - interval '1 month')::date
    ELSE $2::date END)::timestamp AT TIME ZONE 'Africa/Cairo' AS start_at,
  (CASE $1::text WHEN 'today' THEN local_day + 1 WHEN 'yesterday' THEN local_day
    WHEN 'last_7_days' THEN local_day + 1
    WHEN 'this_month' THEN local_day + 1
    WHEN 'last_week' THEN date_trunc('week', local_day::timestamp)::date
    WHEN 'last_month' THEN date_trunc('month', local_day::timestamp)::date
    ELSE $3::date + 1 END)::timestamp AT TIME ZONE 'Africa/Cairo' AS end_at
  FROM (SELECT (now() AT TIME ZONE 'Africa/Cairo')::date AS local_day) today)`;

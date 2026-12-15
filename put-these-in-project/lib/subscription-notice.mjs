// Pure presentation logic; never changes tenant or subscription status.
export function subscriptionNotice(endsAt, checkedAt) {
  if (endsAt == null || checkedAt == null) return null;
  const end=new Date(endsAt).getTime(), now=new Date(checkedAt).getTime();
  if(!Number.isFinite(end) || !Number.isFinite(now)) return null;
  const diff=end-now;
  if(diff>5*24*60*60*1000) return null;
  return {expired:diff<=0,days_remaining:Math.max(0,Math.ceil(diff/(24*60*60*1000)))};
}

// Decimal MB. This is a planning estimate. A separate write-time transaction
// must enforce the limit using actual database and batch sizes.
export function capacity(days, databaseBytes, rowBytes = 154, targetMB = 350) {
  const positive = n => Number.isSafeInteger(n) && n > 0;
  if (!Array.isArray(days) || days.length !== 3 || !positive(databaseBytes) ||
      !positive(rowBytes) || !positive(targetMB) || targetMB > 350) throw Error('Invalid sizing inputs');
  const sorted = [...days].sort((a,b)=>a.sample_day.localeCompare(b.sample_day));
  let previous;
  for (const d of sorted) {
    const t = Date.parse(d.sample_day+'T00:00:00Z');
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0,10)!==d.sample_day ||
        (previous !== undefined && t-previous !== 86400000) ||
        d.total_chunks!==9 || d.complete_chunks!==9 || d.partial_chunks!==0 || d.pending_chunks!==0 ||
        !positive(d.records) || !positive(d.response_bytes)) throw Error('Incomplete or invalid sizing window');
    previous=t;
  }
  const totals = field => sorted.reduce((a,d)=>a+d[field],0);
  const records = totals('records'), bytes = totals('response_bytes');
  const peak = Math.max(...sorted.map(d=>d.records))*rowBytes;
  const target = targetMB*1e6;
  const forecast = [7,14,30,45,60,90].map(days=>{
    const typed = Math.ceil(records*days*rowBytes/3), raw = Math.ceil(bytes*days/3);
    const peakTotal = databaseBytes+peak*days;
    if (![typed,raw,peakTotal].every(positive)) throw Error('Unsafe sizing arithmetic');
    const status = peakTotal>=target?'halt':peakTotal>=target*.9?'archive_due':peakTotal>=target*.8?'warning':'below_warning';
    return {days,typed,raw,peakTotal,status};
  });
  return {records,bytes,forecast};
}

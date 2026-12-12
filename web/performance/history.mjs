// Match both boundaries. Never compare measurements from unlike reporting periods.
export function pairedRows(a, b, limit) {
  const periods = new Map();
  for (const [i, rows] of [a,b].entries()) {
    for (const [start,end,ms] of rows) {
      const key = end+'|'+start;
      const row = periods.get(key) ?? [start,end,null,null];
      row[i+2] = ms;
      periods.set(key,row);
    }
  }
  return Array.from(periods.keys()).sort().slice(-limit).map(key=>periods.get(key));
}

export function publicPage(raw) {
  if (typeof raw!=='string' || !raw || /[\s\\\u0000-\u001f\u007f]/.test(raw) || raw.length>2048) return null;
  try {
    const input=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
    // Reject explicit ports (including default ports) and credentials before URL canonicalization.
    const authority=input.slice(input.indexOf('://')+3).split(/[/?#]/)[0];
    if (!authority || /[:@%]/.test(authority)) return null;
    const url=new URL(input);
    const labels=url.hostname.split('.');
    if (url.username || url.password || url.port || url.hostname.length>253 || labels.length<2 ||
      labels.some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
      !/^[a-z]{2,63}$/i.test(labels.at(-1)) ||
      /\.(local|internal|localhost|lan|home|arpa|test|invalid|example|onion)$/i.test(url.hostname)) return null;
    url.hash=''; url.search='';
    return url;
  } catch { return null; }
}

export function googleHistory(page) {
  return 'https://cruxvis.withgoogle.com/#/?'+new URLSearchParams({
    view:'cwvsummary',url:page.origin+'/',identifier:'origin',device:'PHONE',
    periodStart:'0',periodEnd:'-1',display:'p75s'
  });
}

// Keep HTTP and HTTPS observations separate. The weekly directory uses HTTPS.
export function siteKey(page) {
  return page.protocol==='https:' ? page.hostname : page.origin;
}

function day(value) {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const ts=Date.parse(value);
  return Number.isFinite(ts) && new Date(ts).toISOString().startsWith(value) ? ts : NaN;
}

export function liveTable(payload, origin, saved=[]) {
  const {data,fetched_at}=payload??{};
  if(data?.origin!==origin || !Array.isArray(data.rows) || !data.rows.length ||
     data.rows.length>40 || typeof fetched_at!=='string' || !Number.isFinite(Date.parse(fetched_at))) {
    throw new Error('Invalid history');
  }
  let last=-Infinity;
  const intervals=new Map(saved.map(row=>[row[0]+'|'+row[1],row]));
  for(const row of data.rows){
    if(!Array.isArray(row)||row.length!==3) throw new Error('Invalid row');
    const [start,end,value]=row;
    const through=day(end);
    if(through-day(start)!==27*86400000 || through<=last ||
       !Number.isSafeInteger(value) || value<0) throw new Error('Invalid measurement');
    intervals.set(start+'|'+end,row);
    last=through;
  }
  return {checked:fetched_at,rows:[...intervals.values()].sort((a,b)=>a[1].localeCompare(b[1]))};
}

export function lookupIssue(status, retry) {
  if(status===404) return 'Google has no phone history for this address. Check the final hostname, including www, or try PageSpeed.';
  if(status===400) return 'Enter a public website without a password, IP address or port.';
  if(status===429) {
    const seconds=Number(retry);
    return 'Live checks are busy. '+(Number.isSafeInteger(seconds) && seconds>0 && seconds<=86400
      ? 'Try again in '+seconds+' seconds.' : 'Please try again later.');
  }
  return 'Live history is unavailable. Browse the saved directory or open Google’s phone history above.';
}

// Keep a single calendar anchor even as people narrow the list by department.
// Only compare complete 28-day windows with the same offset between both ends.
export function savedChanges(tables,weeks){
  const shift=weeks*7*86400000;
  const valid=r=>Number.isFinite(r[2]) && r[2]>=0 && day(r[1])-day(r[0])===27*86400000;
  let end=-Infinity;
  for(const t of tables)for(const r of t.rows)if(valid(r))end=Math.max(end,day(r[1]));
  const deltas=new Map();
  if(!Number.isFinite(end)||![4,12,24].includes(weeks))return {deltas};
  for(const t of tables){
    const current=t.rows.find(r=>valid(r)&&day(r[1])===end);
    const prior=t.rows.find(r=>valid(r)&&day(r[1])===end-shift);
    if(current&&prior)deltas.set(t.title,{before:prior[2],after:current[2],delta:current[2]-prior[2]});
  }
  const stamp=t=>new Date(t).toISOString().slice(0,10);
  return {from:stamp(end-shift),to:stamp(end),deltas};
}

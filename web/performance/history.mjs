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
  if (!raw || /[\s\\]/.test(raw) || raw.length>2048) return null;
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://'+raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(url.hostname) ||
      /\.(local|internal|localhost|lan|home|arpa)$/i.test(url.hostname)) return null;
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

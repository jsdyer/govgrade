const $ = id => document.getElementById(id);
const query = $('site-search'), filter = $('level'), list = $('sites'), result = $('reading');
const seconds = n => (n/1000).toFixed(2)+' s';
const lab = $('lab-link');
const node = (tag, text, cls='') => {
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  return el;
};
function publicPage(raw) {
  if (!raw || /\s/.test(raw)) return null;
  try {
    const url = new URL(raw.includes('://') ? raw : 'https://'+raw);
    if(!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
       !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname) || /\.(local|internal|localhost|\d+)$/i.test(url.hostname))return null;
    url.hash='';url.search='';
    return url;
  } catch { return null; }
}
function suggest(page) {
  lab.hidden=!page;
  if(page) {
    lab.href='https://pagespeed.web.dev/analysis?'+new URLSearchParams({url:page.href,form_factor:'mobile'});
    lab.textContent='Test '+page.hostname+page.pathname.replace(/\/$/,'')+' in Google PageSpeed ↗';
  } else lab.removeAttribute('href');
}
async function json(path){
  const r=await fetch(path);
  if(!r.ok)throw Error();
  return r.json();
}
const simplify = x => x.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
async function start(){
  const [{sites},report] = await Promise.all([json('settings.json'),json('captures/crux.json')]);
  const stats = new Map(report.tables.map(t=>[t.title,t.rows]));
  const hosts = Object.keys(sites);
  const latest = host=>stats.get(host)?.at(-1)[2]??Infinity;
  let selected = new URLSearchParams(location.search).get('site');
  if(!hosts.includes(selected)) selected='weather.gc.ca';
  for(const group of new Set(hosts.map(h=>sites[h][1])))filter.add(new Option(group,group));
  function render(){
    const raw=query.value.trim(), url=publicPage(raw);
    const term=simplify(url?.hostname??raw);
    const visible=hosts.filter(h=>(!filter.value||sites[h][1]===filter.value) &&
      (url?h===url.hostname:simplify(sites[h][0]+' '+h).includes(term)));
    if($('order').value==='time')visible.sort((a,b)=>latest(a)-latest(b));
    else visible.sort((a,b)=>sites[a][0].localeCompare(sites[b][0]));
    if(!visible.includes(selected))selected=visible[0];
    const count=visible.filter(h=>stats.has(h)).length;
    $('size').textContent=visible.length?count+' of '+visible.length+' sites have phone data. Checked '+report.checked.slice(0,10)+' UTC.':'No matching Canadian sites.';
    list.replaceChildren();
    for(const h of visible){
      const entry=node('button','');
      entry.type='button';entry.setAttribute('aria-pressed',String(h===selected));
      const label=node('span',sites[h][0]);
      label.append(node('small',h));
      entry.append(label,node('strong',stats.has(h)?seconds(latest(h)):'No data'));
      entry.onclick=()=>{
        selected=h;
        list.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===entry)));
        detail();
      };
      list.append(entry);
    }
    function detail(){
      result.replaceChildren();
      const share=new URL(location.href);
      selected?share.searchParams.set('site',selected):share.searchParams.delete('site');
      history.replaceState(null,'',share);
      suggest(url || (selected&&publicPage(selected)));
      if(!selected){
        result.append(node('h2',url?'Try a mobile lab test':'Try another search'),node('p',url?'This site is outside the saved phone measurements. Use Google PageSpeed above for a new test.':'Clear the filter, type a Canadian site name or enter a public web address.'));
        return;
      }
      const [name,group]=sites[selected], rows=stats.get(selected);
      result.append(node('small',group+' · '+selected),node('h2',name));
      if(!rows){
        result.append(node('p','Google did not publish a phone measurement for this site in this collection. Try a PageSpeed lab test above.'));
        return;
      }
      const [first,last,ms]=rows.at(-1);
      result.append(node('strong',seconds(ms),'readout'), node('p','On 75% of measured phone visits, the largest visible image or text block appeared within this time.'),
        node('small',first+' to '+last+' · site-wide'));
      const max=Math.max(...rows.map(r=>r[2]));
      const chart=node('ol','', 'history');
      for(const [start,end,n] of rows){
        const li=node('li',''),bar=node('i','');
        bar.style.width=100*n/max+'%';
        bar.title=start+' to '+end;
        const track=node('span','');track.append(bar);
        li.append(node('time',end),track,node('b',seconds(n)));chart.append(li);
      }
      result.append(node('h3','Loading time by period end'),chart,node('small','Shorter is faster. Each line covers 28 days. Consecutive periods overlap.'));
    }
    detail();
    list.scrollTop=0;
    const active=list.querySelector('[aria-pressed=true]');
    if(active)list.scrollTop=active.offsetTop-list.clientHeight/2+active.offsetHeight/2;
  }
  query.oninput=filter.onchange=$('order').onchange=render;
  $('select-site').onsubmit=e=>{e.preventDefault();render();};
  $('clear').onclick=()=>{query.value='';filter.value='';render();query.focus();};
  render();
}
start().catch(()=>{$('size').textContent='Saved measurements are unavailable. Enter a public address to use Google PageSpeed.';
  query.oninput=()=>suggest(publicPage(query.value.trim()));$('select-site').onsubmit=e=>e.preventDefault();});

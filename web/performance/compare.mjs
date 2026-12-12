import {googleHistory, pairedRows, publicPage, siteKey, liveTable, lookupIssue} from './history.mjs';

const $ = id => document.getElementById(id);
const query = $('site-search'), filter = $('level'), list = $('sites'), result = $('summary');
const versus=$('versus'), periods=$('periods');
const seconds = n => n==null?'—':(n/1000).toFixed(2)+' s';
const lab = $('lab-link'), field=$('crux-link'), pin=$('pin');
const check=$('live-check'), notice=$('live-status');
const endpoint='https://coolcode-visitor-api.jeffdyer.workers.dev/api/govgrade/history';
const node = (tag, text, cls='') => {
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  return el;
};
const storage='coolcode:govgrade:sites:v1';
let saved = [];
try {
  const values=JSON.parse(localStorage.getItem(storage));
  if(Array.isArray(values)) saved=[...new Set(values.map(v=>typeof v==='string'&&publicPage(v)?.origin).filter(Boolean))];
} catch { /* Private browsing may disable storage. */ }

function suggest(page) {
  lab.hidden=field.hidden=pin.hidden=!page;
  if(page) {
    lab.href='https://pagespeed.web.dev/analysis?'+new URLSearchParams({url:page.href,form_factor:'mobile'});
    lab.textContent='Test '+page.hostname+page.pathname.replace(/\/$/,'')+' in PageSpeed ↗';
    field.href=googleHistory(page);
    field.textContent='Open Google history ↗';
    pin.textContent=saved.includes(page.origin)?'Remove saved site':'Save site';
    pin.onclick=()=>{
      const next=saved.includes(page.origin)?saved.filter(v=>v!==page.origin):[...saved,page.origin];
      try {
        localStorage.setItem(storage,JSON.stringify(next));
        saved=next;
        shortlist();
        suggest(page);
      } catch { pin.textContent='Storage unavailable'; }
    };
  } else {
    lab.removeAttribute('href');
    field.removeAttribute('href');
    pin.onclick=null;
  }
}
function shortlist(){
  $('shortlist').replaceChildren();
  for(const url of saved){
    const b=node('button',siteKey(new URL(url)));
    b.onclick=()=>{
      filter.value='';
      query.value=url;
      query.dispatchEvent(new Event('input'));
    };
    $('shortlist').append(b);
  }
}
async function json(path){
  const r=await fetch(path);
  if(!r.ok)throw Error();
  return r.json();
}
const simplify = x => x.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');

function draw(rows, name, other){
  const box=$('trend');
  box.replaceChildren();
  const common=rows.filter(r=>r[2]!=null && (!other||r[3]!=null));
  const latest=common.at(-1);
  let takeaway='No overlapping measurements in this selection.';
  if(other && latest){
    const difference=latest[2]-latest[3];
    takeaway=(difference===0?'Both match at '+seconds(latest[2]):name+' was '+Math.abs(difference)+' ms '+(difference>0?'slower':'faster')+' than '+other)+' for the period ending '+latest[1]+'.';
  } else if(!other && latest){
    const change=latest[2]-common[0][2];
    takeaway=(common.length===1?'One period saved':change===0?'No change':Math.abs(change)+' ms '+(change>0?'slower':'faster'))+' from '+common[0][1]+' to '+latest[1]+'.';
  }
  box.append(node('p',takeaway,'delta'));
  const legend=node('div','','legend');
  legend.append(node('span',name));
  if(other)legend.append(node('span',other));
  box.append(legend);
  const peak=Math.max(1,...rows.flatMap(r=>r.slice(2)));
  const scale=Math.ceil(peak/500)*500;
  const svg=(type,attrs)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',type);
    for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val);
    return el;
  };
  const chart=svg('svg',{viewBox:'0 0 440 175',role:'img','aria-label':'Loading time in seconds. Exact values are in the period list below.'});
  const start=Date.parse(rows[0][1]), span=Date.parse(rows.at(-1)[1])-start;
  const x=date=>span?54+372*(Date.parse(date)-start)/span:240;
  const y=ms=>143-125*ms/scale;
  for(const n of [0,scale/2,scale]){
    const label=svg('text',{x:0,y:y(n)+5});
    label.textContent=(n/1000).toFixed(2)+'s';
    chart.append(label,svg('path',{d:'M54 '+y(n)+' H426',stroke:'#ccd6d4'}));
  }
  for(const [index,anchor] of [[0,'start'],[-1,'end']]){
    if(index===-1&&!span)continue;
    const label=svg('text',{x:index?426:54,y:167,'text-anchor':anchor});
    label.textContent=rows.at(index)[1];
    chart.append(label);
  }
  for(const column of other?[2,3]:[2]){
    const colour=column===2?'#17634e':'#93431c';
    let prev;
    for(const row of rows){
      const value=row[column],date=row[1];
      if(value==null){prev=null; continue;}
      if(prev && Date.parse(date)-Date.parse(prev[1])===7*86400000){
        chart.append(svg('line',{x1:x(prev[1]),y1:y(prev[column]),x2:x(date),y2:y(value),stroke:colour,
          'stroke-width':2.4,'stroke-dasharray':column===3?'5 2':'none'}));
      }
      const point=svg('circle',{cx:x(date),cy:y(value),r:2.9,fill:colour});
      const title=svg('title',{});
      title.textContent=(column===2?name:other)+' · '+date+' · '+value+' ms';
      point.append(title);
      chart.append(point);
      prev=row;
    }
  }
  box.append(chart,node('small','Shorter is faster. Each date ends a 28-day period. Periods overlap. Gaps mean a measurement is missing.'));
  const details=node('details',''),values=node('ol','','history');
  details.append(node('summary','Exact times in milliseconds ('+rows.length+' periods)'));
  for(const [first,last,a,b] of [...rows].reverse()){
    const li=node('li','');
    li.append(node('span',first+' – '+last),node('b',a??'—'));
    if(other) li.append(node('b',b??'—'));
    values.append(li);
  }
  details.append(values);
  box.append(details);
}

async function start(){
  const [config,report]=await Promise.all([
    json('settings.json').catch(()=>({})),
    json('captures/crux.json').catch(()=>({tables:[]})),
  ]);
  const sites={...report.sites,...config.sites};
  const directory=new Map(report.tables.map(t=>[t.title,t]));
  const aliases=report.aliases??{};
  const hosts=Object.keys(sites).sort((a,b)=>sites[a][0].localeCompare(sites[b][0]));
  const live=new Map();
  const measurement=h=>live.get(h)??directory.get(h);
  const label=h=>sites[h]?.[0]??h;
  const latest=h=>measurement(h)?.rows.at(-1)[2]??Infinity;
  const params=new URLSearchParams(location.search);
  let selected=params.get('site');
  if(!hosts.includes(selected)) selected=hosts.includes('weather.gc.ca')?'weather.gc.ca':hosts[0];
  let other=params.get('with')??'';
  if(!directory.has(other)||other===selected)other='';
  if(['8','20'].includes(params.get('periods')))periods.value=params.get('periods');
  for(const group of new Set(hosts.map(h=>sites[h][1])))filter.add(new Option(group,group));

  function choices(){
    versus.replaceChildren(new Option('Single site',''));
    for(const h of [...live.keys()].reverse()){
      versus.add(new Option(h+' · live',h));
    }
    for(const h of hosts){
      if(directory.has(h)&&!live.has(h))versus.add(new Option(label(h),h));
    }
    $('recent').hidden=!live.size;
    $('live-sites').replaceChildren();
    for(const h of live.keys()){
      const b=node('button',h);
      b.onclick=()=>{
        query.value=h;
        filter.value='';
        render();
      };
      $('live-sites').append(b);
    }
  }

  function trend(){
    // Only a fully saved comparison is reproducible from a public link.
    const url=new URL(location.href);
    const canShare=hosts.includes(selected) && !live.has(selected) && !live.has(other);
    for(const [key,val] of [['site',selected],['with',other],['periods',periods.value==='0'?'':periods.value]]){
      if(canShare && val) url.searchParams.set(key,val);
      else url.searchParams.delete(key);
    }
    if(url.href!==location.href)history.replaceState(null,'',url);
    const table=measurement(selected);
    if(!table){$('trend').replaceChildren();return;}
    const rows=pairedRows(table.rows,measurement(other)?.rows??[],Number(periods.value));
    draw(rows,selected,other);
    if(live.has(other))$('trend').append(node('small',other+' checked '+live.get(other).checked.slice(0,10)+' UTC.'));
  }

  let pending=null;
  function resetCheck(){
    pending?.abort();
    pending=null;
    check.disabled=false;
    notice.textContent='';
  }
  async function lookup(origin){
    if(pending)return;
    const host=siteKey(new URL(origin));
    const request=new AbortController();
    pending=request;
    const timer=setTimeout(()=>request.abort(),22000);
    check.disabled=true;
    notice.textContent='Checking published phone history for '+host+'…';
    try {
      const response=await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin}),
        credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:request.signal,
      });
      if(pending!==request)return;
      if(!response.ok){
        notice.textContent=lookupIssue(response.status,response.headers.get('Retry-After'));
        return;
      }
      const data=await response.json();
      if(pending!==request)return;
      const table=liveTable(data,origin,measurement(host)?.rows);
      const previous=[...live.keys()].reverse().find(h=>h!==host);
      live.delete(host);
      live.set(host,table);
      if(!other||other===host)other=previous??'';
      selected=host;
      choices();
      render();
      const count=data.data.rows.length;
      notice.textContent='Loaded '+count+(count===1?' period':' periods')+' for '+host+'. '+
        (other?'Comparing with '+other+'.':'Check another address to compare the two sites.');
    }catch{
      if(pending===request)notice.textContent=lookupIssue(503);
    }finally{
      clearTimeout(timer);
      if(pending===request){pending=null;check.disabled=false;}
    }
  }

  versus.onchange=()=>{other=versus.value;notice.textContent='';trend();};
  periods.onchange=trend;
  function render(){
    resetCheck();
    const raw=query.value.trim(),url=publicPage(raw);
    $('select-site').classList.toggle('by-origin',!!url);
    const term=simplify(raw);
    const matchingName=h=>(aliases[h]??[]).find(a=>term&&simplify(a).includes(term));
    const visible=hosts.filter(h=>(url?h===siteKey(url):(!filter.value||sites[h][1]===filter.value)&&
      (simplify(label(h)+' '+h).includes(term)||matchingName(h))));
    if($('order').value==='time')visible.sort((a,b)=>latest(a)-latest(b));
    if(url && live.has(siteKey(url)))selected=siteKey(url);
    else if(!visible.includes(selected))selected=visible[0];
    const count=visible.filter(h=>directory.has(h)).length;
    $('size').textContent=!report.checked?'The saved directory is unavailable. You can still check a public URL.':
      visible.length?(visible.length===1?(count?'1 site has saved phone data.':'No saved phone data for this site.'):
        count+' of '+visible.length+' sites have saved phone data.')+' Directory checked '+report.checked.slice(0,10)+' UTC.':
      url?'':'No matching Canadian sites.';
    list.replaceChildren();
    list.hidden=!visible.length;
    for(const h of visible){
      const entry=node('button','');
      entry.type='button';
      entry.setAttribute('aria-pressed',String(h===selected));
      const name=node('span',matchingName(h)||label(h));
      name.append(node('small',h+(live.has(h)?' · live':'')));
      entry.append(name,node('strong',measurement(h)?seconds(latest(h)):'No data'));
      entry.onclick=()=>{
        resetCheck();
        selected=h;
        list.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===entry)));
        detail();
      };
      list.append(entry);
    }
    function detail(){
      result.replaceChildren();
      const page=url || (selected&&publicPage(selected));
      suggest(page);
      check.hidden=!page;
      check.textContent=page?'Check '+siteKey(page)+' here':'Check phone history';
      check.onclick=page?()=>lookup(page.origin):null;
      const table=measurement(selected);
      $('comparison').hidden=!table;
      if(other===selected)other='';
      for(const opt of versus.options)opt.disabled=opt.value===selected;
      versus.value=other;
      for(const button of $('live-sites').children)button.setAttribute('aria-pressed',String(button.textContent===selected));
      trend();
      if(!selected){
        result.append(node('h2',url?'Check '+siteKey(url):'Try another search'),node('p',url?
          'Use the check button to see real phone visits here if Google has enough data for this site. PageSpeed offers a separate simulated visit.':
          'Clear the filter, type a Canadian service name or enter a public web address without credentials or a port.'));
        return;
      }
      const group=live.has(selected)?'Live lookup · '+table.checked.slice(0,10)+' UTC':sites[selected][1];
      result.append(node('small',group+' · '+selected),node('h2',matchingName(selected)||label(selected)));
      if((aliases[selected]?.length??0)>1)result.append(node('small','Shared website. Results cover all of '+selected+', including other departments.'));
      if(!table){
        result.append(node('p','No phone data in the saved collection. Try a live check or open PageSpeed above.'));
        return;
      }
      const [first,last,ms]=table.rows.at(-1);
      result.append(node('strong',seconds(ms),'readout'),node('small',first+' to '+last+' · site-wide'),
        node('p','On 75% of measured phone visits, the largest visible image or text block appeared within this time.'));
      if(live.has(selected)&&directory.has(selected))result.append(node('small','Earlier saved periods appear here when available.'));
      if(!live.has(selected)&&table.checked && table.checked!==report.checked)result.append(node('small','Last available history retrieved '+table.checked.slice(0,10)+' UTC.'));
    }
    detail();
    list.scrollTop=0;
    const active=list.querySelector('[aria-pressed=true]');
    if(active)list.scrollTop=active.offsetTop-list.clientHeight/2+active.offsetHeight/2;
  }
  query.oninput=filter.onchange=$('order').onchange=render;
  $('select-site').onsubmit=e=>{e.preventDefault();render();};
  $('clear').onclick=()=>{query.value='';filter.value='';other='';render();query.focus();};
  $('clear-live').onclick=()=>{
    live.clear();
    choices();
    $('clear').click();
  };
  choices();
  render();
}
shortlist();
start().catch(()=>{
  check.hidden=true;
  $('size').textContent='Saved measurements are unavailable. Enter a public address to check it on Google.';
  query.oninput=()=>suggest(publicPage(query.value.trim()));
  $('select-site').onsubmit=e=>e.preventDefault();
});

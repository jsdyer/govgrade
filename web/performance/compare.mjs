import {googleHistory, pairedRows, publicPage} from './history.mjs';

const $ = id => document.getElementById(id);
const query = $('site-search'), filter = $('level'), list = $('sites'), result = $('summary');
const versus=$('versus'), periods=$('periods');
const seconds = n => n==null?'—':(n/1000).toFixed(2)+' s';
const lab = $('lab-link'), field=$('crux-link'), pin=$('pin');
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
    field.textContent='Phone history on Google ↗';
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
    const b=node('button',new URL(url).host);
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
  const [config,report]=await Promise.all([json('settings.json'),json('captures/crux.json')]);
  const sites={...report.sites,...config.sites};
  const stats=new Map(report.tables.map(t=>[t.title,t]));
  const aliases=report.aliases??{};
  const hosts=Object.keys(sites).sort((a,b)=>sites[a][0].localeCompare(sites[b][0]));
  const latest=h=>stats.get(h)?.rows.at(-1)[2]??Infinity;
  const params=new URLSearchParams(location.search);
  let selected=params.get('site');
  if(!hosts.includes(selected)) selected=hosts.includes('weather.gc.ca')?'weather.gc.ca':hosts[0];
  let other=params.get('with')??'';
  if(!stats.has(other)||other===selected)other='';
  if(['8','20'].includes(params.get('periods')))periods.value=params.get('periods');
  for(const group of new Set(hosts.map(h=>sites[h][1])))filter.add(new Option(group,group));
  for(const [label,value] of [['Single site',''],...hosts.filter(h=>stats.has(h)).map(h=>[sites[h][0],h])]){
    versus.add(new Option(label,value));
  }
  function trend(){
    const url=new URL(location.href);
    for(const [key,val] of [['site',selected],['with',other],['periods',periods.value==='0'?'':periods.value]]){
      if(val) url.searchParams.set(key,val);
      else url.searchParams.delete(key);
    }
    history.replaceState(null,'',url);
    if(!stats.has(selected))return;
    const rows=pairedRows(stats.get(selected).rows,stats.get(other)?.rows??[],Number(periods.value));
    draw(rows,selected,other);
  }
  versus.onchange=()=>{other=versus.value;trend();};
  periods.onchange=trend;
  function render(){
    const raw=query.value.trim(),url=publicPage(raw);
    const term=simplify(url?.hostname??raw);
    const matchingName=h=>(aliases[h]??[]).find(a=>term&&simplify(a).includes(term));
    const visible=hosts.filter(h=>(url?h===url.hostname:(!filter.value||sites[h][1]===filter.value)&&
      (simplify(sites[h][0]+' '+h).includes(term)||matchingName(h))));
    if($('order').value==='time')visible.sort((a,b)=>latest(a)-latest(b));
    if(!visible.includes(selected))selected=visible[0];
    const count=visible.filter(h=>stats.has(h)).length;
    $('size').textContent=visible.length?count+' of '+visible.length+' sites have phone data. Checked '+report.checked.slice(0,10)+' UTC.':'No matching Canadian sites.';
    list.replaceChildren();
    list.hidden=!visible.length;
    for(const h of visible){
      const entry=node('button','');
      entry.type='button';
      entry.setAttribute('aria-pressed',String(h===selected));
      const label=node('span',matchingName(h)||sites[h][0]);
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
      suggest(url || (selected&&publicPage(selected)));
      const table=stats.get(selected);
      $('comparison').hidden=!table;
      if(other===selected)other='';
      for(const opt of versus.options)opt.disabled=opt.value===selected;
      versus.value=other;
      trend();
      if(!selected){
        result.append(node('h2',url?'Check '+url.hostname:'Try another search'),node('p',url?
          'This address is outside the saved directory. Check for real phone visits in Google’s history or run a simulated visit in PageSpeed. Saving a shortcut here does not schedule collection.':
          'Clear the filter, type a Canadian service name or enter a public web address.'));
        return;
      }
      const [name,group]=sites[selected];
      result.append(node('small',group+' · '+selected),node('h2',matchingName(selected)||name));
      if((aliases[selected]?.length??0)>1)result.append(node('small','Shared website. Results cover all of '+selected+', including other departments.'));
      if(!table){
        result.append(node('p','No phone data in the saved collection. Google PageSpeed can still run a lab test for this address.'));
        return;
      }
      const [first,last,ms]=table.rows.at(-1);
      result.append(node('strong',seconds(ms),'readout'),node('small',first+' to '+last+' · site-wide'),
        node('p','On 75% of measured phone visits, the largest visible image or text block appeared within this time.'));
      if(table.checked && table.checked!==report.checked)result.append(node('small','Last available history retrieved '+table.checked.slice(0,10)+' UTC.'));
    }
    detail();
    list.scrollTop=0;
    const active=list.querySelector('[aria-pressed=true]');
    if(active)list.scrollTop=active.offsetTop-list.clientHeight/2+active.offsetHeight/2;
  }
  query.oninput=filter.onchange=$('order').onchange=render;
  $('select-site').onsubmit=e=>{e.preventDefault();render();};
  $('clear').onclick=()=>{query.value='';filter.value='';other='';render();query.focus();};
  render();
}
shortlist();
start().catch(()=>{
  $('size').textContent='Saved measurements are unavailable. Enter a public address to check it on Google.';
  query.oninput=()=>suggest(publicPage(query.value.trim()));
  $('select-site').onsubmit=e=>e.preventDefault();
});

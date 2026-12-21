import {filterSites,compareScores,parseImport,reportCSV} from './model.mjs';
import {$,el,link,formatDate,getJSON,capturePath,download,stat,evidence,fail} from './shared.mjs';
let manifest,capture,previous,selected='coolcode.ca';const localReports=new Map();let shown=[];let loadToken=0;
const stateLabel=s=>({ready:'Report available',collection_paused:'Collection paused',permission_required:'Permission required',provider_error:'Provider error',fetch_failed:'Report unavailable',dns:'DNS in progress',in_progress:'Assessment in progress',error:'Provider error'})[s]??s;
const badge=(text,cls='')=>el('span',text,'badge '+cls);
function sites(){return capture.sites.map(s=>({...s,observatory:localReports.get(s.host)??s.observatory}));}
function render() {
  if (!capture) return;
  const all = sites();
  shown = filterSites(all, $('#search').value, $('#coverage').value);
  $('#edition').textContent = 'Captured ' + formatDate(capture.captured_at);
  $('#stats').replaceChildren(
    stat(all.length,'sites in this capture'),
    stat(all.filter(s=>s.observatory.state==='ready').length,'reports available'),
    stat(all.filter(s=>s.group==='government'&&s.observatory.state!=='ready').length,'government gaps'),
    stat(manifest.captures.length,'saved captures')
  );
  $('#clear-local').hidden = !localReports.size;
  $('#result-count').textContent = shown.length + (shown.length===1?' website':' websites') + ' · Select a report';
  if (!shown.some(s=>s.host===selected)) selected=shown[0]?.host;
  const index = shown.findIndex(s=>s.host===selected);
  $('#pager').hidden = index < 0;
  $('#position').textContent = index < 0 ? '' : (index+1)+' of '+shown.length;
  $('#prior-site').disabled = index <= 0;
  $('#next-site').disabled = index < 0 || index === shown.length-1;
  $('#export').disabled = !shown.length;
  const list = $('#sites');
  const scroll = list.scrollTop;
  list.replaceChildren();
  for (const s of shown) {
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-pressed',String(s.host===selected));
    const row=el('div',null,'row'), label=el('div');
    label.append(el('strong',s.name), el('small',s.host,'domain'), el('br'),
      el('small',s.region+' · '+(s.group==='owned'?'owned site':'government')));
    row.append(label,el('span',s.observatory.grade??'—','grade '+(/^[EF]/.test(s.observatory.grade??'')?'low':'')));
    b.append(row);
    b.addEventListener('click',()=>readReport(s));
    list.append(b);
  }
  list.scrollTop = scroll;
  if (index >= 0) {
    renderDetail(shown[index]);
    const current = list.children[index];
    const top = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 0) list.scrollTop += top;
    if (top + current.offsetHeight > list.clientHeight) list.scrollTop += top + current.offsetHeight - list.clientHeight;
  } else {
    list.append(el('p','No websites match. Try a shorter search or reset filters.','empty'));
    $('#detail').replaceChildren(el('p','Clear a filter to view provider evidence.','empty'));
  }
}

function readReport(site) {
  if (!site) return;
  selected = site.host;
  render();
  $('#report').focus({preventScroll:true});
  $('#report').scrollIntoView({block:'start'});
}

function step(delta) {
  const i = shown.findIndex(s=>s.host===selected);
  if (i >= 0) readReport(shown[i+delta]);
}

$('#prior-site').onclick = ()=>step(-1);
$('#next-site').onclick = ()=>step(1);
$('#return-site').onclick = ()=>$('#sites [aria-pressed="true"]')?.focus();
$('#reset').onclick = ()=>{
  $('#search').value='';
  $('#coverage').value='available';
  render();
  $('#search').focus();
};

function renderDetail(s){const d=$('#detail');d.replaceChildren();const head=el('div',null,'detail-title'),title=el('div');title.append(el('p',s.region+' / '+(s.group==='owned'?'operator-owned site':'public website'),'eyebrow'),el('h2',s.name),el('p',s.host,'muted small domain'));head.append(title,badge(s.observatory.local_import?'Local import':stateLabel(s.observatory.state),s.observatory.state==='ready'?'green':'amber'));d.append(head);if(s.observatory.local_import)d.append(el('p','Local report: the imported payload does not verify its hostname. This association was chosen in this tab. It is excluded from published history.','callout warning'));
const grid=el('div',null,'provider-grid'),obs=el('div',null,'provider'),tls=el('div',null,'provider');obs.append(el('div','HTTP security controls','provider-name'),el('p','MDN Observatory','small muted'));const grade=el('div',null,'grade-line');grade.append(el('strong',s.observatory.grade??'—','grade '+(/^[EF]/.test(s.observatory.grade??'')?'low':'')),el('span',s.observatory.score!==undefined?`${s.observatory.score} provider points`:'No grade available','small muted'));obs.append(grade,el('p','This is MDN’s HTTP security grade. It is separate from the TLS grade and is not a finding that the website has been compromised.','small muted'));if(s.observatory.state==='ready'){obs.append(el('p',`Assessed ${formatDate(s.observatory.scanned_at)}`,'small'));const old=previous?.sites.find(x=>x.host===s.host)?.observatory;if (old?.state === 'ready' && !s.observatory.local_import) {
  const note=el('div',null,'earlier');
  note.append(el('strong','Previous capture · '+formatDate(previous.captured_at)), el('span', 'MDN '+old.grade+' · '+old.score+' points'),el('span',compareScores(old,s.observatory).label));
  const back=el('button','Open earlier report');
  back.type='button';
  back.onclick=()=>changeCapture(currentIndex-1,true);
  note.append(back);
  obs.append(note);
} else {
  obs.append(el('p',compareScores(old,s.observatory).label,'small muted'));
}
obs.append(el('p',`Algorithm ${s.observatory.algorithm_version} · ${s.observatory.tests.length} test records`,'small muted'));const penalties=s.observatory.tests.filter(t=>Number.isFinite(t.score_modifier)&&t.score_modifier<0);if(penalties.length){obs.append(el('strong','Why points were deducted','small'));const list=el('ul',null,'small');for(const t of penalties)list.append(el('li',t.title+': '+t.score_modifier+' points'));obs.append(list);}}else obs.append(el('p',s.observatory.message,'small muted'));tls.append(el('div','Personal TLS check','provider-name'),el('p','Qualys SSL Labs','small muted'));if(s.group==='owned'){tls.append(link('Run owner’s TLS check','https://github.com/jsdyer/govgrade/actions/workflows/personal-tls.yml'),el('p','Choose Run workflow, select ' + s.host + ' (or enter it as custom_host), then open the run Summary for your provider report. Uses the registered email stored in GitHub; no key enters this page.','small muted'));}else{tls.append(el('p','This target is not included in the personal checker.','small muted'));}tls.append(link('Open SSL Labs','https://www.ssllabs.com/ssltest/'));for(const endpoint of s.tls.endpoints??[])tls.append(el('p',`${endpoint.address}: ${endpoint.grade??endpoint.status??'No grade'}`,'small'));grid.append(obs,tls);d.append(grid);
const history=s.observatory.history??[];d.append(el('h3','Provider assessment history'));if(history.length){const timeline=el('div',null,'history');for(const h of history){const n=el('div',null,'history-item');n.append(el('strong',h.grade),el('span',formatDate(h.scanned_at)),el('br'),el('span',`${h.score} points`));timeline.append(n);}d.append(timeline,el('p','Provider history can predate our captures. Older entries may not identify an algorithm version; they are not treated as comparable score changes.','small muted'));}else d.append(el('p','No published provider history is held for this site.','empty'));
if(s.observatory.tests?.length){d.append(el('hr',null,'divider'),el('h3','What the provider checked'));const wrap=el('div',null,'table-wrap'),table=el('table'),thead=el('thead'),tr=el('tr');for(const name of ['Control','Result','Points','Provider finding'])tr.append(el('th',name));thead.append(tr);table.append(thead);const body=el('tbody');for(const t of s.observatory.tests){const row=el('tr');row.append(el('td',t.title));const status=el('td');status.append(badge(t.pass===true?'Pass':t.pass===false?'Fail':'Not applicable',t.pass===true?'green':t.pass===false?'red':''));row.append(status,el('td',Number.isFinite(t.score_modifier)?String(t.score_modifier):'Not supplied'),el('td',t.result));Array.from(row.cells).forEach((cell,index)=>cell.dataset.heading=tr.cells[index].textContent);
body.append(row);}table.append(body);wrap.append(table);d.append(wrap);}
const details=el('details');details.append(el('summary','Evidence & collection boundary'));const body=el('div');const source=capture.sources.find(x=>x.sha256===s.observatory.raw_sha256);body.append(evidence([['Capture date',formatDate(capture.captured_at)],['Provider date',formatDate(s.observatory.scanned_at)],['Scan ID',s.observatory.scan_id],['Raw SHA-256',s.observatory.raw_sha256],['Archived response',source?link('Read exact JSON','./data/'+source.archive_path):'No archived provider response'],['Collection method',s.group==='owned'?'One allowlisted MDN GET; a cache miss can trigger a remote provider scan.':'Disabled. Cached-only public history access was not established.'],['TLS method','Owner-run personal API client for configured owned sites; full results remain at SSL Labs. Public API report publication is not enabled.']]));details.append(body);d.append(details);}
let currentIndex = -1;
let importVersion = 0;
function dateControls(index) {
  $('#capture').value = String(index);
  $('#older').disabled = index <= 0;
  $('#newer').disabled = index >= manifest.captures.length - 1;
  $('#latest').hidden = $('#newer').disabled;
}

async function changeCapture(index, stayOnReport=false) {
  if (!manifest?.captures[index]) return;
  const token = ++loadToken;
  importVersion++;
  dateControls(index);
  $('#import').disabled = true;
  $('#filters').setAttribute('aria-busy','true');
  $('#error').style.display='none';
  $('#edition').textContent='Opening capture…';
  try {
    const [next,old] = await Promise.all([
      getJSON(capturePath(manifest.captures[index].path)),
      index>0 ? getJSON(capturePath(manifest.captures[index-1].path)) : null
    ]);
    if (token!==loadToken) return;
    currentIndex=index;
    capture=next;
    previous=old;
    localReports.clear();
    $('#import-status').textContent='';
    render();
    if (stayOnReport) {
      $('#report').focus({preventScroll:true});
      $('#report').scrollIntoView({block:'start'});
    }
  } catch (err) {
    if (token!==loadToken) return;
    if (capture) {
      dateControls(currentIndex);
      render();
    }
    fail(err);
  } finally {
    if (token===loadToken) {
      $('#import').disabled=false;
      $('#filters').removeAttribute('aria-busy');
    }
  }
}
$('#search').addEventListener('input',render);
$('#coverage').addEventListener('change',render);
$('#capture').addEventListener('change',()=>changeCapture(Number($('#capture').value)));
$('#older').onclick=()=>changeCapture(Number($('#capture').value)-1);
$('#newer').onclick=()=>changeCapture(Number($('#capture').value)+1);
$('#latest').onclick=()=>changeCapture(manifest.captures.length-1);
$('#export').onclick=()=>capture&&download(reportCSV(shown,capture.captured_at),'govgrade-reports.csv');
$('#clear-local').onclick=()=>{
  importVersion++;
  localReports.clear();
  $('#import-status').textContent='Local reports cleared.';
  render();
  $('#import').focus();
};
$('#import').addEventListener('change',async event=>{
  const version=++importVersion;
  const host=selected;
  try {
    const file=event.target.files[0];
    if (!file) return;
    if (!host) throw Error('Select a website first.');
    if (file.size>2_000_000) throw Error('Choose a JSON report smaller than 2 MB.');
    const text=await file.text();
    if (version!==importVersion) return;
    localReports.set(host,parseImport(JSON.parse(text)));
    $('#import-status').textContent='Loaded into this tab only. Hostname association with '+host+' is unverified.';
    render();
  } catch(error) {
    if (version===importVersion) $('#import-status').textContent=error.message;
  }
  event.target.value='';
});
try{manifest=await getJSON('./data/manifest.json');manifest.captures.forEach((c,i)=>{const o=el('option',formatDate(c.captured_at));o.value=String(i);$('#capture').append(o);});$('#capture').value=String(manifest.captures.length-1);await changeCapture(manifest.captures.length-1);}catch(error){fail(error);}

getJSON('./data/settings.json').then(c=>{$('#owned-sites').textContent=c.owned_sites.map(s=>s.name+' ('+s.host+')').join(' · ');}).catch(()=>{$('#owned-sites').textContent='Open config/sites.json for the current list.';});

// Open the comparison panel when following its in-page link or a bookmark.
function revealComparison() {
  if (location.hash === '#compare') document.getElementById('compare').open = true;
}
window.addEventListener('hashchange', revealComparison);
revealComparison();

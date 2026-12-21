"""CI-only Chromium checks at a GitHub Pages project subpath."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import tempfile
import threading
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def check_visitor_history(page):
    requests=[]
    endpoint='https://coolcode-visitor-api.jeffdyer.workers.dev/api/govgrade/history'
    def respond(route):
        request=route.request
        headers={'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'Retry-After',
                 'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS'}
        if request.method=='OPTIONS':
            return route.fulfill(status=204,headers=headers)
        requests.append(request)
        origin=request.post_data_json['origin']
        status={'https://empty.site.ca':404,'https://busy.site.ca':429,'https://offline.site.ca':503}.get(origin,200)
        if status!=200:
            return route.fulfill(status=status,json={'error':{'code':'message','message':'sensitive'}},
                                 headers={**headers,'Retry-After':'60'})
        ms=1500 if origin=='https://alpha.site.ca' else 1250
        route.fulfill(status=200,headers=headers,json={'data':{'origin':origin,
            'rows':[['2026-01-01','2026-01-28',1300],['2026-01-08','2026-02-04',ms]]},
            'fetched_at':'2026-02-12T00:00:00Z'})
    page.route(endpoint,respond)
    query=page.locator('#site-search')
    button=page.locator('#live-check')
    status=page.locator('#live-status')
    for invalid in ['name:pass@site.ca','localhost','http://example.ca:80']:
        query.fill(invalid)
        assert button.is_hidden()
    for i,host in enumerate(['alpha.site.ca','bravo.site.ca']):
        query.fill(host+'/docs?token=private#fragment')
        query.press('Enter')
        assert len(requests)==i
        button.click()
        status.filter(has_text='Loaded 2 periods').wait_for()
        request=requests[-1]
        assert request.method=='POST' and request.post_data_json=={'origin':'https://'+host}
        assert not {'referer','cookie'} & request.all_headers().keys()
        assert host not in page.url and host not in page.evaluate('JSON.stringify(localStorage)')
        assert page.locator('#live-sites button').count()==i+1
    assert 'bravo.site.ca was 250 ms faster than alpha.site.ca' in page.locator('.delta').inner_text()
    assert page.locator('.legend span').count()==2
    page.set_viewport_size({'width':320,'height':840})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Live comparison overflow'
    page.locator('#versus').select_option('weather.gc.ca')
    assert 'weather.gc.ca' in page.locator('.legend').inner_text()
    for host,message in [('empty','no phone history'),('busy','60 seconds'),('offline','saved directory')]:
        query.fill(host+'.site.ca')
        button.click()
        status.filter(has_text=message).wait_for()
        assert 'sensitive' not in status.inner_text()
        assert page.locator('#lab-link').is_visible() and page.locator('#crux-link').is_visible()
    page.locator('#live-sites button').first.click()
    assert page.locator('#trend svg').is_visible() and len(requests)==5
    page.locator('#clear-live').click()
    assert page.locator('#recent').is_hidden()
    assert page.locator('#sites button').count()>0
    assert page.locator('#versus option[value="alpha.site.ca"]').count()==0
    page.unroute(endpoint,respond)

def main():
    shots=ROOT/'browser-checks';shots.mkdir(exist_ok=True)
    manifest=json.loads((ROOT/'data/manifest.json').read_text());capture=json.loads((ROOT/'data'/manifest['captures'][-1]['path']).read_text());site_count=len(capture['sites']);available_count=sum(s['observatory']['state']=='ready' for s in capture['sites'])
    with tempfile.TemporaryDirectory() as temp:
        shutil.copytree(ROOT/'dist',Path(temp)/ROOT.name)
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=temp))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch()
                page=browser.new_page(viewport={'width':1280,'height':1000})
                errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
                page.goto(f'http://127.0.0.1:{server.server_port}/{ROOT.name}/')
                page.locator('#edition').filter(has_text='Captured').wait_for()
                assert page.locator('#sites button').count()==available_count
                assert 'parked domain' in page.locator('.intro').inner_text()
                assert page.locator('#compare summary').is_visible()
                assert not page.locator('#manage-sites').evaluate('el => el.open')
                assert page.locator('a[href*=personal-tls]').count()>=1
                if available_count > 1:
                    page.locator('#next-site').click()
                    assert page.locator('#position').inner_text().startswith('2 of ')
                    page.locator('#return-site').click()
                    assert page.evaluate("document.activeElement.matches('#sites button[aria-pressed=true]')")
                    page.locator('#prior-site').click()
                page.locator('#search').fill('no-such-site.invalid')
                assert page.locator('#export').is_disabled()
                page.locator('#reset').click()
                assert page.locator('#search').input_value() == ''
                if len(manifest['captures']) > 1:
                    page.locator('#older').click()
                    page.wait_for_selector('#filters:not([aria-busy])')
                    assert page.input_value('#capture') == str(len(manifest['captures'])-2)
                    page.locator('#latest').click()
                    page.wait_for_selector('#filters:not([aria-busy])')
                    assert page.input_value('#capture') == str(len(manifest['captures'])-1)
                    assert page.locator('#newer').is_disabled()
                page.locator('#coverage').select_option('all')
                assert page.locator('#sites button').count()==site_count
                assert 'CoolCode' in page.locator('#detail').inner_text()
                assert 'MDN Observatory' in page.locator('#detail').inner_text()
                assert 'separate from the TLS grade' in page.locator('#detail').inner_text()
                page.locator('#owned-sites').filter(has_text='hackme.ca').wait_for(state='attached')
                assert page.locator('#detail tbody tr').count()>0
                page.locator('#sites button').filter(has_text='Government of Canada').click()
                assert 'Collection paused' in page.locator('#detail').inner_text()
                assert 'not included in the personal checker' in page.locator('#detail').inner_text()
                page.locator('#search').fill('<img src=x onerror=alert(1)>')
                assert page.locator('#sites button').count()==0
                assert page.locator('img').count()==0
                page.locator('#search').fill('')
                page.locator('#coverage').select_option('available')
                assert page.locator('#sites button').count()==available_count
                with page.expect_download() as event: page.locator('#export').click()
                assert event.value.suggested_filename=='govgrade-reports.csv'
                page.locator('.callout a[href="#compare"]').click()
                page.locator('#import').wait_for()
                payload={'scan':{'grade':'A','score':90,'algorithm_version':6,'scanned_at':'2026-11-22T00:00:00Z'},'tests':{'test':{'title':'<img src=x onerror=alert(1)>','pass':False,'result':'literal text'}}}
                page.locator('#import').set_input_files({'name':'report.json','mimeType':'application/json','buffer':json.dumps(payload).encode()})
                page.locator('#import-status').filter(has_text='Loaded into this tab').wait_for()
                assert 'unverified' in page.locator('#import-status').inner_text()
                assert '<img src=x' in page.locator('#detail').inner_text()
                assert page.locator('img').count()==0
                page.locator('#clear-local').click()
                assert not page.is_visible('#clear-local')
                assert 'Local import' not in page.inner_text('#detail')
                page.locator('#capture').dispatch_event('change')
                page.locator('#detail tbody tr').first.wait_for()
                page.locator('#coverage').select_option('all')

                page.screenshot(path=str(shots/'desktop.png'),full_page=True)
                page.set_viewport_size({'width':390,'height':844})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal mobile overflow'
                page.screenshot(path=str(shots/'mobile.png'),full_page=True)
                page.goto(f'http://127.0.0.1:{server.server_port}/{ROOT.name}/performance/')
                page.locator('#trend svg').wait_for()
                page.select_option('#order','faster')
                page.locator('#changes').wait_for()
                if page.locator('#sites button').count():
                    assert '−' in page.locator('#sites button').first.inner_text()
                    page.locator('#trend input[type=range]').press('Home')
                    assert 'ms' in page.inner_text('#trend output')
                    page.select_option('#apart','12')
                    assert 'apart=12' in page.url or 'No saved pairs' in page.inner_text('#changes')
                page.select_option('#order','slower')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.click('#clear')
                page.locator('#site-search').fill('Halifax')
                assert 'Halifax' in page.locator('#summary').inner_text()
                page.locator('#versus').select_option('weather.gc.ca')
                assert 'weather.gc.ca' in page.locator('.legend').inner_text()
                page.locator('#periods').select_option('8')
                assert 0 < page.locator('.history li').count() <= 8
                page.reload()
                page.locator('#trend svg').wait_for()
                assert page.locator('#versus').input_value()=='weather.gc.ca'
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.locator('#site-search').fill('new.example.ca/contact?token=hidden#ref')
                assert 'hidden' not in page.locator('#lab-link').get_attribute('href')
                assert 'contact' not in page.locator('#crux-link').get_attribute('href')
                page.locator('#pin').click()
                page.reload()
                page.locator('#sites button').first.wait_for()
                page.locator('#shortlist button').click()
                assert page.locator('#site-search').input_value()=='https://new.example.ca'
                page.locator('#pin').click()
                assert not page.locator('#shortlist button').count()
                check_visitor_history(page)
                assert not errors,errors
                browser.close()
        finally: server.shutdown()
    print('Browser checks passed: subpath, real data, filters, export, safe text, desktop and mobile')
if __name__=='__main__':main()

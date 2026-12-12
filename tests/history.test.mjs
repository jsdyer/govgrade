import test from 'node:test';
import assert from 'node:assert/strict';
import {googleHistory,pairedRows,publicPage,siteKey,liveTable,lookupIssue} from '../web/performance/history.mjs';

test('Align both boundaries before comparing. Retain missing weeks and all old values.',()=>{
  const a=[['01','28',0],['08','35',1123]];
  const b=[['02','28',324],['08','35',1200],['15','42',1010]];
  assert.deepEqual(pairedRows(a,b,0),[['01','28',0,null],['02','28',null,324],['08','35',1123,1200],['15','42',null,1010]]);
  assert.deepEqual(pairedRows(a,b,2),[['08','35',1123,1200],['15','42',null,1010]]);
});

test('Custom pages lose their query and fragment. Origin history drops the path too.',()=>{
  for (const raw of ['ftp://example.ca','http://localhost','http://localhost.local','127.0.0.1',
                     'https://user:pw@example.ca','http://[::1]','https://example.ca:8080','hello world']) {
    assert.equal(publicPage(raw),null);
  }
  const page=publicPage('new.example.org/path?q=search#fragment');
  assert.equal(page.href,'https://new.example.org/path');
  const params=new URLSearchParams(googleHistory(page).split('?')[1]);
  assert.equal(params.get('url'),'https://new.example.org/');
  assert.equal(params.get('device'),'PHONE');
});

test('Only public HTTP(S) origins can be checked. Protocols stay separate.',()=>{
  for (const value of ['example.org:443','http://example.org:80','https://@example.org',
    'https://localhost','www.private.internal','home.lan','127.1','0x7f000001',
    'foo.bar.test','://broken','example.com://oops','my-example-.com','fake..tld']) {
    assert.equal(publicPage(value),null,value);
  }
  assert.equal(siteKey(publicPage('EXAMPLE.org/path?q=private#fragment')),'example.org');
  assert.equal(siteKey(publicPage('http://example.org')),'http://example.org');
});

test('Live values merge by both boundaries without changing the saved series',()=>{
  const origin='https://www.example.org';
  const checked='2026-02-12T00:00:00Z';
  const saved=[['2025-12-25','2026-01-21',900],['2026-01-01','2026-01-28',100]];
  const rows=[['2026-01-01','2026-01-28',1300],['2026-01-08','2026-02-04',1200]];
  const make=(r=rows,host=origin)=>liveTable({data:{origin:host,rows:r},fetched_at:checked},origin,saved);
  assert.deepEqual(make(),{checked,rows:[saved[0],...rows]});
  assert.equal(saved[1][2],100);
  assert.throws(()=>make(rows,'http://www.example.org'));
  for(const data of [[],Array(41).fill(rows[0]),[rows[1],rows[0]],[rows[0],rows[0]],
    [['2026-01-01','2026-01-29',123]], [['2026-02-30','2026-03-29',123]],
    [['2026-01-01','2026-01-28',null]], [['2026-01-01','2026-01-28',-23]]]) {
    assert.throws(()=>make(data));
  }
});

test('Failure messages offer useful alternatives and ignore arbitrary retry text',()=>{
  assert.match(lookupIssue(404),/PageSpeed/);
  assert.match(lookupIssue(429,'60'),/60 seconds/);
  assert.doesNotMatch(lookupIssue(429,'evil'),/evil/);
  assert.match(lookupIssue(503),/saved directory/);
});

import {savedChanges} from '../web/performance/history.mjs';
test('saved movement only compares matching windows at the same cutoff',()=>{
 const now=['2026-01-29','2026-02-25',1300], earlier=['2026-01-01','2026-01-28',2000];
 const tables=[{title:'one',rows:[earlier,now]},{title:'stale',rows:[earlier]},
   {title:'incomplete',rows:[['2026-01-02','2026-01-28',500],now]},
   {title:'unmatched',rows:[['2025-12-25','2026-01-21',50],now]}];
 const {from,to,deltas}=savedChanges(tables,4);
 assert.deepEqual([from,to],['2026-01-28','2026-02-25']);
 assert.deepEqual([...deltas],[['one',{before:2000,after:1300,delta:-700}]]);
 assert.equal(savedChanges(tables,12).deltas.size,0);
 assert.equal(savedChanges([],4).deltas.size,0);
});

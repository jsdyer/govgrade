import test from 'node:test';
import assert from 'node:assert/strict';
import {googleHistory,pairedRows,publicPage} from '../web/performance/history.mjs';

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

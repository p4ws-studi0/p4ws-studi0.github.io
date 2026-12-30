import test from 'node:test';
import assert from 'node:assert/strict';
import { documentHandler } from '../supabase/functions/hq-document/index.ts';

const project = 'https://project.example';
const env = {SUPABASE_URL: project, SUPABASE_ANON_KEY:'app', SUPABASE_SERVICE_ROLE_KEY:'server'};
const file = 'printables-example.pdf';
const approved = {success:true, active:true, user_id:'staff'};
const request = (filename = file, headers = {authorization:'Bearer caller'}) =>
  new Request(project + '/functions/v1/hq-document', {method:'POST',headers,body:JSON.stringify({file:filename})});

test('checks Slack with the caller session each time and returns bytes only, even for a previously used link', async () => {
  const calls = [];
  const handler = documentHandler(env, async (url, opts) => {
    calls.push([url, opts]);
    if (calls.length === 1) return Response.json(approved);
    if (calls.length === 2) return new Response('%PDF-example',{headers:{'x-private':'no'}});
    return Response.json({success:false,active:false}, {status:403});
  });
  const res = await handler(request());
  assert.equal(await res.text(), '%PDF-example');
  assert.equal(res.headers.get('content-type'),'application/octet-stream');
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(res.headers.get('x-private'),null);
  assert.equal((await handler(request())).status,403);
  assert.equal(calls.length,3);
  assert.equal(calls[0][0],project + '/functions/v1/hq-workspace-access');
  assert.equal(calls[2][0],calls[0][0]);
  assert.equal(calls[0][1].headers.Authorization,'Bearer caller');
  assert.equal(calls[0][1].body,'{}');
  assert.equal(calls[1][0],project + '/storage/v1/object/authenticated/hq-staff-documents/' + file);
  assert.equal(calls[1][1].headers.Authorization,'Bearer server');
  assert.ok(calls.every(([,opts])=>opts.redirect==='error'));
});

test('requires a logged-in user and accepts only a single document filename', async () => {
  let calls=0;
  const handler=documentHandler(env,async()=>{calls++; throw Error()});
  assert.equal((await handler(request(file,{}))).status,401);
  assert.equal((await handler(request(file,{origin:'https://other.example',authorization:'Bearer caller'}))).status,403);
  for(const name of ['../foo.pdf','printables-a/other.pdf','printables-a%2Ftest.pdf','printables-abc.pdf?download','https://invalid.test/a.pdf','printables-app.html','private-key.pdf',null]) {
    assert.equal((await handler(request(name))).status,400);
  }
  assert.equal(calls,0);
});

test('lost access, malformed responses and Slack outages never retrieve a document', async () => {
  for (const result of [{success:true,active:false}, {active:true}, {success:true,active:true}, null, 'offline']) {
    let checks=0;
    const handler=documentHandler(env,async()=>{checks++;if(result==='offline')throw Error();return Response.json(result)});
    const res=await handler(request());
    assert.ok([403,503].includes(res.status)); assert.equal(await res.text(),''); assert.equal(checks,1);
  }
});

test('a failed private read never returns a storage error body or URL',async()=>{
  let count=0;
  const handler=documentHandler(env,async()=>++count===1?Response.json(approved):new Response('private',{status:404}));
  const res=await handler(request());
  assert.equal(res.status,404);
  assert.equal(await res.text(),'');
});

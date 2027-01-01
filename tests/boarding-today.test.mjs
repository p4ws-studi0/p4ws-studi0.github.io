import test from 'node:test';
import assert from 'node:assert/strict';
import {createSummary, createHandler} from '../supabase/functions/hq-boarding-today/index.ts';

const day='2027-01-01', now=()=>Date.parse('2027-01-01T21:00:00Z');
const env={GINGR_API_KEY:'staff-key', GINGR_BOARDING_DAYS:'30',SUPABASE_URL:'https://project.example',SUPABASE_ANON_KEY:'public'};
const org={GINGR_ORGANIZATION_API_KEY:'organization-key'};
const stamp=date=>String(Date.parse(date)/1000);
function row(id,overrides={}) {
  return {reservation_id:id,created_date:stamp('2027-01-01T05:00:00Z'),reservation_type:{id:7},
    start_date:stamp('2027-01-20T12:00:00Z'),...overrides};
}
const standard=rows=>createSummary(env,async()=>Response.json({success:true,error:false,data:rows}),now)();
const orgRow=(id,overrides={})=>({id,attributes:{createdDate:'2027-01-01T22:30:00Z',bookingTypeId:20,startDate:'2029-03-01T12:00:00Z',sourceId:11,...overrides}});
const page=(data,total=data.length,currentPage=1,lastPage=1)=>Response.json({data,meta:{currentPage,lastPage,total}});

test('staff API fetches adjacent 30-day stay windows, counts distinct newly booked boarding stays, and discloses the last covered date',async()=>{
  const dates=[];
  let inFlight=0, max=0;
  const summary=createSummary({GINGR_API_KEY:'staff-key'},async(url,opts)=>{
    assert.equal(url,'https://pawspet.gingrapp.com/api/v1/reservations');
    assert.equal(opts.method,'POST');
    assert.equal(opts.redirect,'error');
    const params=Object.fromEntries(opts.body);
    assert.equal(params.key,'staff-key');
    assert.equal(params.location_id,'1');
    assert.equal(params.checked_in,'false');
    dates.push([params.start_date,params.end_date]);
    inFlight++; max=Math.max(inFlight,max);
    await Promise.resolve();inFlight--;
    return Response.json({data:params.start_date===day ? {'2':row('9'),'5':row(10,{reservation_type:{id:'22'}})} :
      params.start_date==='2027-01-31' ? [row(9)] :
      params.end_date==='2027-12-31' ? [row(11,{start_date:'2027-12-31T13:00:00Z',reservation_type:{id:20}})] : []});
  },now);
  const [a,b]=await Promise.all([summary(),summary()]);
  assert.deepEqual(a,b);
  assert.deepEqual(a,{count:3,day,updatedAt:new Date(now()).toISOString(),through:'2027-12-31'});
  assert.equal(max,2);assert.equal(dates.length,13);
  assert.deepEqual(dates[0],[day,'2027-01-30']);
  assert.deepEqual(dates.at(-1),['2027-12-27','2027-12-31']);
  dates.forEach(([start,end],idx)=>{
    if (idx) assert.equal(Date.parse(start)-Date.parse(dates[idx-1][1]),86400000);
    assert.ok((Date.parse(end)-Date.parse(start))/86400000<=29);
  });
  assert.equal((await summary()).count,3);assert.equal(dates.length,13);
});

test('a slow first month does not block the next window on the other reader',async()=>{
  const slow=Promise.withResolvers();
  const dates=[];
  const get=createSummary({...env,GINGR_BOARDING_DAYS:'90'},async(_url,options)=>{
    const start=options.body.get('start_date');
    dates.push(start);
    if (start===day) await slow.promise;
    return Response.json([]);
  },now);
  const jobs=get();
  await new Promise(resolve=>setImmediate(resolve));
  slow.resolve();
  assert.deepEqual(dates,[day,'2027-01-31','2027-03-02']);
  assert.equal((await jobs).count,0);
});

test('Eastern creation dates, not arrivals, drive counts. Waitlist and cancelled stays are excluded',async()=>{
  const result=await standard([row(1),row('1'),row(2,{created_date:'2027-01-02T04:59:59Z'}),
    row(3,{created_date:'2027-01-02T05:00:00Z'}),row(4,{created_date:'2027-01-01T04:59:59Z'}),
    row(5,{reservation_type:{id:5}}),row(6,{cancelled_date:'1798848000'}),
    row(7,{wait_list_date:'1798848000'}),row(8,{wait_list_date:'1798848000',confirmed_date:'1798848100'}),
    row(9,{start_date:'2027-08-01T15:00:00Z'}),row(10,{cancelled:true})]);
  assert.equal(result.count,3);
  assert.equal((await standard([])).count,0);
});

test('boarding counts include all booking channels and ignore differences in creator metadata',async()=>{
  const result=await standard([
    row(1,{created_by:'11',self_made:'0'}),row('1',{created_by:22,self_made:1}),
    row(2,{created_by:11,self_made:0}),row(3,{self_made:true}),row(4,{created_by:null}),
    row(5,{approved_by:11,owner:{created_by:22},animal:{created_by:11}}),
  ]);
  assert.deepEqual(result,{day,count:5,through:'2027-01-30',updatedAt:new Date(now()).toISOString()});
});

test('organization API filters creation dates across all stay dates and pages',async()=>{
  const get=createSummary({...env,...org},async(url,options)=>{
    const u=new URL(url),p=u.searchParams;
    assert.equal(u.origin,'https://docs.gingr.io');
    assert.equal(u.pathname,'/v1/bookings');
    assert.equal(options.headers['X-Api-Key'],org.GINGR_ORGANIZATION_API_KEY);
    assert.equal(options.headers.subdomain,'pawspet');
    assert.equal(p.get('filter[created][from]'),'2026-12-31');
    assert.equal(p.get('filter[created][to]'),'2027-01-02');
    assert.deepEqual(p.getAll('filter[bookingTypeIds][]'),['7','20','22']);
    const n=Number(p.get('page[number]'));
    return page(n===1?[orgRow(1),orgRow(2,{status:'cancelled'}),orgRow(3,{createdDate:'2027-01-01T03:00:00Z'})]:
      [orgRow(4,{status:'wait_listed'}),orgRow(5,{bookingTypeId:22}),orgRow(6,{bookingTypeId:8})],6,n,2);
  },now);
  assert.deepEqual(await get(),{day,count:2,through:null,updatedAt:new Date(now()).toISOString()});
});

test('neither reader requests Partner details or returns staff data, even with legacy secrets configured',async()=>{
  const legacy={GINGR_PARTNER_API_KEY:'partner-key',GINGR_BOOKING_STAFF_JSON:'{"11":"Taylor"}'};
  for (const useOrg of [false,true]) {
    const calls=[];
    const get=createSummary({...env,...legacy,...(useOrg?org:{})},async url=>{
      const u=new URL(url);
      calls.push(u.origin+u.pathname);
      return useOrg ? page([orgRow(1),orgRow(2)]) : Response.json([row(1),row(2)]);
    },now);
    assert.deepEqual(await get(),{day,count:2,through:useOrg?null:'2027-01-30',updatedAt:new Date(now()).toISOString()});
    assert.deepEqual(calls,[useOrg?'https://docs.gingr.io/v1/bookings':'https://pawspet.gingrapp.com/api/v1/reservations']);
  }
});

test('missing fields, conflicting duplicates and truncated sources never silently return zero or a partial count',async()=>{
  for (const invalid of [[{}],[row(1,{created_date:null})],[row(1),row(1,{cancelled:1})],null,{'message':'offline'}])
    await assert.rejects(standard(invalid));
  for (const invalid of [()=>page([orgRow(1)],2),()=>page([orgRow(1),orgRow(1)],2),()=>page([],0,3,4),()=>Response.json({data:[]})])
    await assert.rejects(createSummary(org,invalid,now)());
  let calls=0;
  const get=createSummary({...env,GINGR_BOARDING_DAYS:'60'},async()=>++calls===1?Response.json([row(8)]):new Response('',{status:429}),now);
  await assert.rejects(get());await assert.rejects(get());assert.equal(calls,2);
});

test('daily cache resets at Eastern midnight including DST weekends',async()=>{
  for (const start of ['2027-03-15T03:59:59Z','2027-11-08T04:59:59Z']){
    let t=Date.parse(start),reads=0;
    const get=createSummary(env,async()=>{reads++;return Response.json({data:[]})},()=>t);
    const d=(await get()).day;t+=1000;
    assert.notEqual((await get()).day,d);assert.equal(reads,2);
  }
});

test('HQ membership is required before each cache read. The response has no raw records or credentials',async()=>{
  let approved=true,checks=0,reads=0;
  const handler=createHandler(env,async(url,opts)=>{
    if (url.includes('hq-workspace-access')){
      checks++;assert.equal(opts.headers.Authorization,'Bearer caller');
      return Response.json({success:true,active:approved,user_id:'approved'});
    }
    reads++;
    assert.equal(opts.headers.Authorization,undefined);
    return Response.json([row(100,{created_by:'private-staff',owner:{name:'private-owner'},animal:{name:'test-pet'}})]);
  },now);
  const call=(body='{}',headers={authorization:'Bearer caller'})=>handler(new Request('https://project.example/functions/v1/hq-boarding-today',{method:'POST',headers,body}));
  assert.equal((await call('{}',{})).status,401);
  assert.equal((await call('{}',{origin:'https://other.example'})).status,403);
  assert.equal((await call('{"location_id":2}')).status,400);
  const out=await call();assert.equal(out.status,200);
  assert.match(out.headers.get('cache-control'),/no-store/);
  const body=await out.text();
  assert.doesNotMatch(body,/private-owner|private-staff|staff-key|test-pet|reservation_id|caller|approved/);
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(),['count','day','through','updatedAt']);
  assert.equal((await call()).status,200);
  approved=false;assert.equal((await call()).status,403);assert.equal(checks,3);assert.equal(reads,1);
});

const ticket='00000000-0000-4000-8000-000000000001';
const securedEnv={...env,SUPABASE_SERVICE_ROLE_KEY:'private-service-test-key'};
const snapshot={day,count:2,through:'2027-01-30',updatedAt:new Date(now()).toISOString()};
const membership=env.SUPABASE_URL+'/functions/v1/hq-workspace-access';
const claim=env.SUPABASE_URL+'/rest/v1/rpc/hq_boarding_claim';
const save=env.SUPABASE_URL+'/rest/v1/rpc/hq_boarding_save';
const reservations='https://pawspet.gingrapp.com/api/v1/reservations';

function securedLookup(claimResult) {
  const calls=[];
  const handler=createHandler(securedEnv,async(url,init)=>{
    const headers=new Headers(init.headers);
    const body=String(init.body);
    calls.push({url:String(url),headers,body,method:init.method});
    switch(String(url)) {
      case membership:
        return Response.json({success:true,active:headers.get('authorization')==='Bearer caller',user_id:'member'});
      case claim: return Response.json(claimResult);
      case reservations:
        return Response.json([row(11,{created_by:'private-staff'}),row(11),row(12),row(13,{cancelled:1})]);
      case save: return Response.json(true);
      default: throw new Error('unexpected request');
    }
  },now);
  async function call(input={},token='caller',origin) {
    const headers=new Headers({authorization:'Bearer '+token,'content-type':'application/json'});
    if (origin) headers.set('origin',origin);
    const response=await handler(new Request(env.SUPABASE_URL+'/functions/v1/hq-boarding-today',{
      headers,method:'POST',body:JSON.stringify(input)
    }));
    const body=await response.text();
    const output=JSON.stringify([...response.headers])+body;
    assert.doesNotMatch(output,/private-service-test-key|staff-key|private-staff|reservation_id|Bearer caller/);
    assert.ok(!output.includes(ticket));
    for (const request of calls) {
      const {url,headers,method,body}=request;
      if (url===claim || url===save) {
        assert.equal(method,'POST');
        assert.equal(headers.get('apikey'),securedEnv.SUPABASE_SERVICE_ROLE_KEY);
        assert.equal(headers.get('authorization'),'Bearer '+securedEnv.SUPABASE_SERVICE_ROLE_KEY);
        assert.deepEqual(JSON.parse(body),url===claim
          ? {p_anon:env.SUPABASE_ANON_KEY,p_ticket:input.ticket??null} : {p_snapshot:snapshot});
      } else {
        assert.ok(![url,JSON.stringify([...headers]),body].some(v=>v.includes(securedEnv.SUPABASE_SERVICE_ROLE_KEY)));
        if (url===reservations) {
          assert.equal(headers.has('authorization'),false);
          assert.equal(new URLSearchParams(body).get('key'),env.GINGR_API_KEY);
        }
      }
    }
    return {status:response.status,body:body?JSON.parse(body):null,urls:calls.map(c=>c.url)};
  }
  return call;
}

test('shared refresh checks membership first and stores only the daily aggregate',async()=>{
  const call=securedLookup({refresh:true});
  assert.deepEqual(await call(),{status:200,body:snapshot,urls:[membership,claim,reservations,save]});
});

test('a new database claim after a failed write always collects a new snapshot',async()=>{
  let time=now(), scans=0;
  const handler=createHandler(securedEnv,async url=>{
    if(url===membership) return Response.json({success:true,active:true,user_id:'member'});
    if(url===claim) return Response.json({refresh:true});
    if(url===reservations) return Response.json(++scans===1 ? [] : [row(1)]);
    if(url===save) return Response.json(scans===2);
    throw new Error('unexpected request');
  },()=>time);
  const call=()=>handler(new Request('https://project.example',{method:'POST',headers:{Authorization:'Bearer caller'},body:'{}'}));
  assert.equal((await call()).status,503);
  time+=121_000;
  assert.equal((await (await call()).json()).count,1);
  assert.equal(scans,2);
});

test('shared cache hits and pending refreshes check membership and do not refetch Gingr',async()=>{
  for (const state of [{snapshot},{snapshot:null},{snapshot,pending:true}]) {
    const call=securedLookup({refresh:false,...state});
    const pending=!state.snapshot || state.pending;
    assert.deepEqual(await call(),{status:pending?202:200,body:pending?{pending:true}:snapshot,urls:[membership,claim]});
  }
});

test('a scheduled refresh needs a validated ticket, saves the total and returns no data',async()=>{
  const valid=securedLookup({refresh:true});
  assert.deepEqual(await valid({ticket},env.SUPABASE_ANON_KEY),{status:204,body:null,urls:[claim,reservations,save]});
  const invalid=securedLookup(null);
  assert.deepEqual(await invalid({ticket},env.SUPABASE_ANON_KEY),{status:403,body:null,urls:[claim]});
});

test('the public key alone, browser tickets and wrong cron credentials cannot bypass membership',async()=>{
  for (const args of [[{},env.SUPABASE_ANON_KEY],[{ticket},env.SUPABASE_ANON_KEY,'https://hq.pawspet.com'],[{ticket},'caller']]) {
    const {status,urls}=await securedLookup({refresh:true})(...args);
    assert.ok([400,401,403].includes(status));
    assert.ok(urls.every(url=>url===membership));
  }
});

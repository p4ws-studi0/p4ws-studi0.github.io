// Only a day-level aggregate leaves this function. Never return Gingr rows, keys or staff IDs.
type Env = Record<string, string | undefined>;
type Booking = {id: string; type: string; created: number; excluded: boolean};
type Summary = {day: string; updatedAt: string; count: number; through: string | null};
const types = new Set(['7', '20', '22']); // Cat, standard dog and luxury dog boarding at Paws
const dateFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit'});
const businessDay = (time: number) => dateFormat.format(time);
const addDays = (date: string, offset: number) =>
  new Date(Date.parse(date+'T12:00:00Z') + offset*86400000).toISOString().slice(0,10);
const keyOK = (key?: string) => !!key && !/\s/.test(key) && key.length<=4096;
const id = (v: unknown) => (typeof v==='string'||Number.isSafeInteger(v)) && /^[1-9]\d{0,18}$/.test(String(v)) ? String(v) : '';
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('INCOMPLETE_SOURCE');
}
function stamp(v: unknown) {
  const t = String(v);
  const n = /^\d{10}$/.test(t)? Number(t)*1000 : /^\d{13}$/.test(t)? Number(t) :
    /^\d{4}-\d\d-\d\dT.+(Z|[+-]\d\d:\d\d)$/i.test(t)? Date.parse(t) : NaN;
  check(Number.isFinite(n));
  return n;
}
const yes = (v: unknown) => v===true || v===1 || v==='1';
const present = (v: unknown) => !!v && v!=='0';

class RateLimit extends Error {}
async function read(request: typeof fetch, url: URL | string, init: RequestInit, signal: AbortSignal) {
  const max=16*1024*1024;
  const response=await request(url,{...init, redirect:'error',signal});
  if (response.status===429) throw new RateLimit();
  if (!response.ok || !response.body || Number(response.headers.get('content-length'))>max) {
    await response.body?.cancel();
    throw new Error('UPSTREAM');
  }
  let size=0, text='';
  const stream=response.body.getReader(), decoder=new TextDecoder();
  try {
    while (true) {
      const {done,value}=await stream.read();
      if (done) break;
      size+=value.length;check(size<=max);
      text+=decoder.decode(value,{stream:true});
    }
  } finally {await stream.cancel().catch(()=>{});}
  const data=JSON.parse(text+decoder.decode());
  check(data && typeof data==='object' && data.success!==false && !data.error && !data.errors &&
    !/error|fail|unauthor/i.test(data.status||''));
  return data;
}

function add(rows: Map<string,Booking>, booking: Booking) {
  check(booking.id);
  const prev=rows.get(booking.id);
  if (prev) {
    check(booking.type===prev.type && booking.created===prev.created && booking.excluded===prev.excluded);
  } else rows.set(booking.id,booking);
}

// Standard staff keys expose stays in 30-day windows. The summary includes the final covered arrival date.
async function standard(env: Env, request: typeof fetch, day: string, rows: Map<string,Booking>, signal: AbortSignal) {
  const days=Number(env.GINGR_BOARDING_DAYS||365);
  check(keyOK(env.GINGR_API_KEY) && Number.isInteger(days) && days>0 && days<=390);
  const through=addDays(day,days-1);
  async function windowStarting(offset: number) {
    const body=new URLSearchParams({key:env.GINGR_API_KEY!,checked_in:'false',location_id:'1',
      start_date:addDays(day,offset),end_date:addDays(day,Math.min(offset+29,days-1))});
    const payload=await read(request,'https://pawspet.gingrapp.com/api/v1/reservations',
      {method:'POST',headers:{Accept:'application/json'},body},signal);
    const source=Object.hasOwn(payload,'data') ? payload.data : payload;
    check(Array.isArray(source) || (source && typeof source==='object' && Object.keys(source).every(k=>/^\d+$/.test(k))));
    const bookings=Array.isArray(source)?source:Object.values(source);
    check(!payload.meta?.nextPage && !(Number(payload.meta?.lastPage)>1) && !(Number(payload.meta?.total)>bookings.length));
    for(const row of bookings) {
      const type=id(row?.reservation_type?.id); check(type);
      if(!types.has(type)) continue;
      const created=stamp(row.created_date);
      if(businessDay(created)!==day) continue;
      const start=businessDay(stamp(row.start_date));
      if(start<day || start>through) continue;
      const excluded=yes(row.cancelled) || present(row.cancelled_date) ||
        (present(row.wait_list_date) && !present(row.wait_list_accepted_date) && !present(row.confirmed_date) && !present(row.check_in_date));
      add(rows,{id:id(row.reservation_id),type,created,excluded});
    }
  }
  // Keep both readers busy without waiting for pairs. Stop queuing on any failed window.
  let next=0;
  async function worker() {
    while (next<days) {
      const offset=next;
      next+=30;
      try { await windowStarting(offset); }
      catch(error) { next=days; throw error; }
    }
  }
  await Promise.all([worker(),worker()]);
  return through;
}

// Fetch adjacent dates too, then apply the Eastern midnight boundary to each creation instant.
async function organization(key: string, request: typeof fetch, day: string, rows: Map<string,Booking>, signal: AbortSignal) {
  check(keyOK(key));
  const url=new URL('https://docs.gingr.io/v1/bookings');
  const p=url.searchParams;
  p.set('filter[created][from]',addDays(day,-1));p.set('filter[created][to]',addDays(day,1));
  p.append('filter[locationIds][]','1');
  for (const type of types) p.append('filter[bookingTypeIds][]',type);
  p.set('page[size]','100');
  const seen=new Set<string>();
  let last=1,expected:number|undefined;
  for (let page=1;page<=last;page++) {
    p.set('page[number]',String(page));
    const payload=await read(request,url.href,{headers:{Accept:'application/vnd.api+json',subdomain:'pawspet','X-Api-Key':key}},signal);
    const {data,meta}=payload;
    check(Array.isArray(data) && meta && Number(meta.currentPage)===page);
    if (page===1) {
      last=Number(meta.lastPage);expected=Number(meta.total);
      check(Number.isSafeInteger(last) && last>=0 && last<=30 && Number.isSafeInteger(expected) && expected>=0);
    }
    check(Number(meta.lastPage)===last && Number(meta.total)===expected && (last>0 || data.length===0));
    for (const item of data) {
      const info=item?.attributes, type=id(info?.bookingTypeId), bookingId=id(item?.id);
      check(type && bookingId);
      seen.add(bookingId);
      if (!types.has(type)) continue;
      const created=stamp(info.createdDate);
      if (businessDay(created)!==day) continue;
      const excluded=['cancelled','canceled','wait_listed','waitlisted'].includes(info.status) || present(info.cancellationDate);
      add(rows,{id:bookingId,type,created,excluded});
    }
  }
  check(seen.size===expected);
  return null;
}

export function createSummary(env: Env, request=fetch, now=Date.now) {
  let cache: Summary | undefined;
  let pending: {day: string; work: Promise<Summary>} | undefined;
  let retryAt=0;

  async function lookup(day: string, started: number) {
    check((!env.GINGR_SUBDOMAIN||env.GINGR_SUBDOMAIN==='pawspet') &&
      (!env.GINGR_LOCATION_ID||env.GINGR_LOCATION_ID==='1'));
    const rows=new Map<string,Booking>();
    const signal=AbortSignal.timeout(env.GINGR_ORGANIZATION_API_KEY ? 24000 : 85000);
    const through=env.GINGR_ORGANIZATION_API_KEY ?
      await organization(env.GINGR_ORGANIZATION_API_KEY,request,day,rows,signal) :
      await standard(env,request,day,rows,signal);
    const count=[...rows.values()].filter(row=>!row.excluded).length;
    check(day===businessDay(now()));
    cache={day,count,through,updatedAt:new Date(started).toISOString()};
    return cache;
  }

  return async function summary() {
    const started=now(),day=businessDay(started);
    if (cache && cache.day===day && started-Date.parse(cache.updatedAt)<300000) return cache;
    if (pending?.day===day) return pending.work;
    if (started<retryAt) throw new RateLimit();
    const work=lookup(day,started).catch(error=>{
      if (error instanceof RateLimit) retryAt=now()+60000;
      throw error;
    }).finally(()=>{if (pending?.day===day) pending=undefined;});
    pending={day,work};
    return work;
  };
}

export function createHandler(env: Env, request=fetch, now=Date.now) {
  const summary=createSummary(env,request,now);
  const origin=env.HQ_ORIGIN?.replace(/\/$/,'') || 'https://hq.pawspet.com';
  const project=env.SUPABASE_URL?.replace(/\/$/,'');
  const apikey=env.SUPABASE_ANON_KEY||env.SUPABASE_PUBLISHABLE_KEY;
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  const deny=(status: number)=>new Response(null,{status,headers});
  const service=env.SUPABASE_SERVICE_ROLE_KEY;
  async function rpc(name:string, args:object) {
    check(service);
    const response=await request(project+'/rest/v1/rpc/hq_boarding_'+name,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),body:JSON.stringify(args),
      headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'}
    });
    check(response.ok);
    return response.json();
  }
  async function shared(ticket:string|null) {
    if (!service) return ticket ? deny(403) : Response.json(await summary(),{headers});
    const state=await rpc('claim',{p_anon:env.SUPABASE_ANON_KEY,p_ticket:ticket});
    if (!state) return deny(403);
    if (state.refresh===true) {
      // The database owns freshness. A retry after a failed save must scan again.
      const fresh=await createSummary(env,request,now)();
      check(await rpc('save',{p_snapshot:fresh})===true);
      return ticket ? deny(204) : Response.json(fresh,{headers});
    }
    if (ticket) return deny(204);
    if (state.pending || !state.snapshot) return Response.json({pending:true},{status:202,headers});
    const {day,count,through,updatedAt}=state.snapshot;
    return Response.json({day,count,through,updatedAt},{headers});
  }
  return async (req: Request) => {
    if (req.headers.has('origin')&&req.headers.get('origin')!==origin) return deny(403);
    if (req.method==='OPTIONS') return deny(204);
    if (req.method!=='POST') return deny(405);
    const bearer=req.headers.get('Authorization');
    if (!bearer || !/^Bearer \S+$/i.test(bearer)) return deny(401);
    if (!project || !apikey || !project.startsWith('https://')) return deny(503);
    if (Number(req.headers.get('Content-Length'))>128) return deny(400);
    const input=await req.json().catch(()=>null);
    if (!input || typeof input!=='object' || Array.isArray(input)) return deny(400);
    try {
      // Scheduled calls only warm the cache. The database consumes a single-use ticket.
      if (Object.keys(input).length) {
        if (Object.keys(input).length!==1 || typeof input.ticket!=='string' ||
            !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(input.ticket)) return deny(400);
        if (req.headers.has('origin') || !env.SUPABASE_ANON_KEY || bearer!=='Bearer '+env.SUPABASE_ANON_KEY) return deny(403);
        return await shared(input.ticket);
      }
      // Same live workspace membership check as the secure viewer, including cache hits.
      const result=await request(project+'/functions/v1/hq-workspace-access',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),body:'{}',
        headers:{Authorization:bearer,apikey,'Content-Type':'application/json'}
      });
      if (!result.ok) return deny(result.status===401||result.status===403?result.status:503);
      const access=await result.json();
      if (access?.success!==true || access.active!==true || !access.user_id) return deny(403);
      return await shared(null);
    } catch(error) {return deny(error instanceof RateLimit?429:503);}
  };
}
if (typeof Deno!=='undefined') {
  const vars=['HQ_ORIGIN','SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEY','GINGR_API_KEY','GINGR_SUBDOMAIN',
    'GINGR_LOCATION_ID','GINGR_BOARDING_DAYS','GINGR_ORGANIZATION_API_KEY','SUPABASE_SERVICE_ROLE_KEY'];
  Deno.serve(createHandler(Object.fromEntries(vars.map(k=>[k,Deno.env.get(k)]))));
}

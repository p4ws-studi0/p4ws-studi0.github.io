// Verify current Slack membership for every open. No public or signed Storage URLs.
export function documentHandler(env: Record<string, string | undefined>, request = fetch) {
  const project = env.SUPABASE_URL?.replace(/\/$/, '');
  const publicKey = env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const origin = env.HQ_ORIGIN?.replace(/\/$/, '') || 'https://hq.pawspet.com';
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin'
  };
  const deny = (status: number) => new Response(null, {status, headers});
  return async (req: Request) => {
    if (req.headers.has('origin') && req.headers.get('origin') !== origin) return deny(403);
    if (req.method === 'OPTIONS') return deny(204);
    if (req.method !== 'POST') return deny(405);
    const bearer = req.headers.get('authorization');
    if (!bearer || !/^Bearer \S+$/i.test(bearer)) return deny(401);
    if (!project || !service || !publicKey) return deny(503);
    if (Number(req.headers.get('content-length')) > 512) return deny(400);
    const input = await req.json().catch(() => null);
    const file = input?.file;
    if (typeof file !== 'string' || file.length > 100 ||
        !/^(printables|price-sheets|info-sheets)(-[a-z0-9]+)+\.(pdf|jpg|png)$/.test(file)) return deny(400);

    try {
      // The workspace function derives the Slack identity from the caller's JWT.
      const check = await request(project + '/functions/v1/hq-workspace-access', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), body: '{}',
        headers: {Authorization: bearer, apikey: publicKey, 'Content-Type': 'application/json'}
      });
      if (!check.ok) return deny([401, 403].includes(check.status) ? check.status : 503);
      const member = await check.json();
      if (member?.success !== true || member.active !== true || !member.user_id) return deny(403);

      const asset = await request(project + '/storage/v1/object/authenticated/hq-staff-documents/' + file, {
        headers: {Authorization: 'Bearer ' + service, apikey: service},
        redirect: 'error', signal: AbortSignal.timeout(20000)
      });
      if (!asset.ok || !asset.body) return deny(asset.status === 404 ? 404 : 503);
      return new Response(asset.body, {
        headers: {...headers, 'Content-Type': 'application/octet-stream'}
      });
    } catch {
      return deny(503);
    }
  };
}

if (typeof Deno !== 'undefined') {
  const names = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SERVICE_ROLE_KEY','HQ_ORIGIN'];
  Deno.serve(documentHandler(Object.fromEntries(names.map(k => [k, Deno.env.get(k)]))));
}

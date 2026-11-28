import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// The gateway may use asymmetric signing keys. Authentication is ALWAYS checked
// by getUser below; verify_jwt=false does not make this an anonymous operation.
Deno.serve(async (request: Request) => {
  const origin = request.headers.get('origin') ?? '';
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? 'http://127.0.0.1:4173,http://127.0.0.1:5173,http://localhost:5173,https://tbhrobrecht.github.io').split(',');
  const headers = { 'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0], 'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Vary': 'Origin', 'Content-Type': 'application/json' };
  const reply = (status: number) => new Response(JSON.stringify({ ok: status === 200 }), { status, headers });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST' || origin && !allowed.includes(origin)) return reply(403);
  const url = Deno.env.get('SUPABASE_URL')!;
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const token = request.headers.get('authorization')?.replace(/^Bearer /i, '');
  if (!token) return reply(401);
  const auth = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await auth.auth.getUser(token);
  if (error || !user?.email) return reply(401);
  try {
    const text = await request.text();
    if (text.length > 4096) return reply(400);
    const { password } = JSON.parse(text);
    if (typeof password !== 'string' || !password) return reply(401);
    const verified = await auth.auth.signInWithPassword({ email: user.email, password });
    if (verified.error || verified.data.user?.id !== user.id) return reply(401);
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    const deleted = await admin.auth.admin.deleteUser(user.id);
    return reply(deleted.error ? 500 : 200);
  } catch { return reply(400); }
});

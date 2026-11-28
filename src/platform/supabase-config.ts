export interface SupabaseConfig { url: string; publishableKey: string; redirectUrl: string }

export function validateProductionConfig(url: string, key: string, redirectUrl: string, base: string) {
  if (!url || !key || !redirectUrl) throw new Error('Cloud release requires VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and VITE_AUTH_REDIRECT_URL.');
  const config = validateSupabaseConfig(url, key, redirectUrl);
  const endpoint = new URL(config.url); const callback = new URL(config.redirectUrl);
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.supabase.co')) throw new Error('Cloud release must use the HTTPS origin of the hosted Supabase project, not a local test stack.');
  if (callback.protocol !== 'https:' || ['localhost','127.0.0.1'].includes(callback.hostname) || callback.pathname !== base) throw new Error('Cloud release callback must be HTTPS and match the deployment base path exactly.');
  return config;
}

export function validateSupabaseConfig(url: string, key: string, redirectUrl: string): SupabaseConfig {
  const endpoint = new URL(url);
  const callback = new URL(redirectUrl);
  const local = (u: URL) => ['localhost', '127.0.0.1'].includes(u.hostname);
  if (endpoint.protocol !== 'https:' && !(local(endpoint) && endpoint.protocol === 'http:')) throw new Error('Supabase requires HTTPS outside local development.');
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) throw new Error('Use the Supabase project origin without credentials or a path.');
  if (callback.protocol !== 'https:' && !(local(callback) && callback.protocol === 'http:')) throw new Error('Authentication redirects require HTTPS outside localhost.');
  if (callback.username || callback.password || callback.search || callback.hash) throw new Error('Use a clean authentication callback URL without credentials or query parameters.');
  if (key === 'sb_publishable_') throw new Error('The publishable key is incomplete.');
  if (key.startsWith('sb_secret_')) throw new Error('A privileged Supabase key must never be used in the frontend.');
  if (!key.startsWith('sb_publishable_')) {
    try {
      const claims = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (claims.role !== 'anon') throw new Error();
    } catch { throw new Error('Use a Supabase publishable key or legacy anon key, never a service-role key.'); }
  }
  return { url: endpoint.origin, publishableKey: key, redirectUrl: callback.href };
}

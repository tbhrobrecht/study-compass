import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function localStatus() {
  const command = 'npx.cmd --yes supabase@3.4.0 status --output json';
  const output = process.platform === 'win32'
    ? execFileSync('cmd.exe', ['/d', '/s', '/c', command], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] })
    : execFileSync('npx', ['--yes','supabase@3.4.0','status','--output','json'], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
  const status = JSON.parse(output);
  if (status.API_URL !== 'http://127.0.0.1:54331') throw new Error('Refusing to use a non-isolated Supabase test project.');
  return status;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = localStatus();
  if (process.argv.includes('--env')) {
    writeFileSync('.env.local', `# Isolated local Supabase. Public browser key only.\nVITE_SUPABASE_URL=${status.API_URL}\nVITE_SUPABASE_PUBLISHABLE_KEY=${status.ANON_KEY}\n`);
    console.log('Wrote public local Supabase configuration to ignored .env.local.');
  } else console.log(`Local Supabase ready: ${status.API_URL}. Credentials were not printed.`);
}

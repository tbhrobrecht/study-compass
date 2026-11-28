import { spawnSync } from 'node:child_process';
import { localStatus } from './supabase-local.mjs';
const status=localStatus(); // Validate isolated target; never emit administrative credentials.
const browser = process.argv.includes('--browser');
if(browser) {
  // Compile the isolated target explicitly. Never rewrite or inherit a user's
  // hosted .env.local when a developer asks to run local account tests.
  const build=spawnSync(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit',env:{...process.env,BASE_PATH:'/',STUDYCOMPASS_REQUIRE_CLOUD:'false',VITE_SUPABASE_URL:status.API_URL,VITE_SUPABASE_PUBLISHABLE_KEY:status.PUBLISHABLE_KEY??status.ANON_KEY,VITE_AUTH_REDIRECT_URL:'http://127.0.0.1:4173/'}});
  if(build.status!==0)process.exit(build.status??1);
}
const args = browser ? ['node_modules/@playwright/test/cli.js','test','e2e/accounts.spec.ts','--workers=1',...process.argv.slice(2).filter(arg=>arg!=='--browser')] : ['node_modules/vitest/vitest.mjs','run','tests/supabase.integration.test.ts','--reporter=verbose','--testTimeout=30000'];
const result = spawnSync(process.execPath,args,{stdio:'inherit',env:{...process.env,STUDYCOMPASS_SUPABASE_TEST:'1',STUDYCOMPASS_TEST_STATUS:JSON.stringify(status)}});
process.exitCode=result.status??1;

import { spawnSync } from 'node:child_process';
import { localStatus } from './supabase-local.mjs';
const status=localStatus(); // Validate isolated target; never emit administrative credentials.
const browser = process.argv.includes('--browser');
const args = browser ? ['node_modules/@playwright/test/cli.js','test','e2e/accounts.spec.ts','--workers=1',...process.argv.slice(2).filter(arg=>arg!=='--browser')] : ['node_modules/vitest/vitest.mjs','run','tests/supabase.integration.test.ts','--reporter=verbose','--testTimeout=30000'];
const result = spawnSync(process.execPath,args,{stdio:'inherit',env:{...process.env,STUDYCOMPASS_SUPABASE_TEST:'1',STUDYCOMPASS_TEST_STATUS:JSON.stringify(status)}});
process.exitCode=result.status??1;

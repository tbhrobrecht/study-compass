import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const directory='local-data/production-build-check';
const baseEnv={...process.env,STUDYCOMPASS_REQUIRE_CLOUD:'true',BASE_PATH:'/study-compass/',VITE_SUPABASE_URL:'https://build-check.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_build_check_only_not_a_real_key',VITE_AUTH_REDIRECT_URL:'https://tbhrobrecht.github.io/study-compass/'};
const build=patch=>spawnSync(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',directory],{encoding:'utf8',env:{...baseEnv,...patch}});
for(const [patch,expected] of [
  [{VITE_SUPABASE_URL:'',VITE_SUPABASE_PUBLISHABLE_KEY:''},'Cloud release requires'],
  [{VITE_SUPABASE_URL:'http://127.0.0.1:54331'},'hosted Supabase project'],
  [{VITE_AUTH_REDIRECT_URL:'https://tbhrobrecht.github.io/'},'base path'],
  [{VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_do_not_bundle_this_key'},'privileged'],
]) {
  const result=build(patch);
  if(result.status===0 || !`${result.stdout}${result.stderr}`.includes(expected))throw new Error('A production configuration failure was not rejected as expected.');
}
const result=build({});
if(result.status!==0)throw new Error('Production subpath build failed.');
const html=readFileSync(join(directory,'index.html'),'utf8');
if(!html.includes('/study-compass/assets/'))throw new Error('Incorrect Pages asset base path.');
const target=JSON.parse(readFileSync(join(directory,'build-target.json'),'utf8'));
if(target.version!==1 || target.cloudOrigin!==baseEnv.VITE_SUPABASE_URL || target.base!==baseEnv.BASE_PATH || Object.keys(target).length!==3)throw new Error('Incorrect or overbroad public build metadata.');
const walk=path=>readdirSync(path,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(path,entry.name)):[join(path,entry.name)]);
for(const file of walk(directory).filter(path=>/\.(js|html|json)$/.test(path))) {
  const content=readFileSync(file,'utf8');
  if(/sb_secret_[A-Za-z0-9_-]{16,}/.test(content))throw new Error('A secret key appeared in the release artifact.');
  for(const token of content.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)??[]) {
    let role;try{role=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).role;}catch{continue;}
    if(role==='service_role')throw new Error('A service-role JWT appeared in the release artifact.');
  }
}
console.log('Production gate: four invalid configurations rejected; HTTPS Pages subpath build and credential scan passed. Placeholder public configuration only; hosted connectivity has not been claimed.');
const browser=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','e2e/release.spec.ts','--workers=2','--output=test-results/release'],{stdio:'inherit',env:{...process.env,STUDYCOMPASS_RELEASE_TEST:'1',PLAYWRIGHT_HTML_OUTPUT_DIR:'playwright-report/release'}});
if(browser.status!==0)process.exitCode=browser.status??1;

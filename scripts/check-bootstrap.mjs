import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { localStatus } from './supabase-local.mjs';
localStatus();
const database=`studycompass_probe_${crypto.randomUUID().replaceAll('-','')}`;
if(!/^studycompass_probe_[a-f0-9]{32}$/.test(database))throw new Error('Invalid disposable database name.');
const container='supabase_db_study-compass-auth-sync';
const sql=(name,input)=>execFileSync('docker',['exec','-i',container,'psql','-U','postgres','-d',name,'-v','ON_ERROR_STOP=1','-At'],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']});
let created=false;
try {
  sql('postgres',`create database ${database};`);created=true;
  // Auth itself is exercised by the real Supabase suite. This empty PostgreSQL
  // database supplies only its public FK/function contract to test fresh DDL.
  sql(database,"create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as 'select null::uuid';");
  const bootstrap=readFileSync(new URL('../supabase/production-bootstrap.sql',import.meta.url),'utf8');sql(database,bootstrap);
  const verification=sql(database,readFileSync(new URL('../supabase/verify-production.sql',import.meta.url),'utf8'));
  if(verification.includes('|FAIL') || verification.trim().split('\n').length!==10)throw new Error('Fresh bootstrap security checks failed.');
  const replay=spawnSync('docker',['exec','-i',container,'psql','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1'],{input:bootstrap,encoding:'utf8'});
  if(replay.status===0 || !replay.stderr?.includes('already installed'))throw new Error('Bootstrap did not safely reject a second installation.');
  console.log('Fresh PostgreSQL bootstrap: 10 security checks passed; repeat installation rejected without resetting data.');
} finally { if(created)sql('postgres',`drop database ${database};`); }

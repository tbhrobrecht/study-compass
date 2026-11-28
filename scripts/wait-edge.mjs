import { setTimeout } from 'node:timers/promises';
import { localStatus } from './supabase-local.mjs';
const status=localStatus(); const deadline=Date.now()+45_000;
while(Date.now()<deadline) {
  try {
    const response=await fetch(`${status.API_URL}/functions/v1/delete-account`,{method:'POST',headers:{apikey:status.ANON_KEY,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1500)});
    if(response.status===401 && (await response.json()).ok===false){console.log('Local deletion function is ready and rejects unauthenticated requests.');process.exit(0);}
  } catch { /* A cold runtime can take a few seconds. */ }
  await setTimeout(500);
}
console.error('The isolated local deletion function did not become ready. No credentials were printed.');process.exitCode=1;

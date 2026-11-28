import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupabaseAuth } from '../src/platform/supabase-auth';
import { validateSupabaseConfig, validateProductionConfig } from '../src/platform/supabase-config';
import { Profiles } from '../src/platform/profiles';
import { StudyRuntime } from '../src/platform/runtime';
import { SupabaseCloud } from '../src/platform/supabase-cloud';
import { StudyDatabase, DexieStorage } from '../src/storage/dexie';
import type { AuthPort, AuthSnapshot } from '../src/ports/auth';

const tokens = () => { const values = new Map<string,string>(); return { getItem:(key:string)=>values.get(key)??null, setItem:(key:string,value:string)=>{values.set(key,value);}, removeItem:(key:string)=>{values.delete(key);} }; };
const config = {url:'http://127.0.0.1:54331',publishableKey:'sb_publishable_test',redirectUrl:'http://127.0.0.1:5173/'};
const user = {id:'d7c1c0de-0000-4000-8000-000000000001',email:'person@example.test',aud:'authenticated',role:'authenticated',created_at:'2026-11-28T09:00:00Z',email_confirmed_at:'2026-11-28T09:00:00Z',app_metadata:{provider:'email'},user_metadata:{}};
const session = (account = user) => { const exp=Math.floor(Date.now()/1000)+3600; return {access_token:[{alg:'HS256'}, {sub:account.id,exp,aud:'authenticated',role:'authenticated'},'signature'].map(v=>Buffer.from(typeof v==='string'?v:JSON.stringify(v)).toString('base64url')).join('.'),refresh_token:'test-refresh',expires_at:exp,expires_in:3600,token_type:'bearer',user:account}; };
const auths:SupabaseAuth[]=[];
afterEach(()=>{for(const a of auths.splice(0))a.dispose();vi.unstubAllGlobals();});

describe('Supabase authentication adapter',()=>{
  it('does not let a late startup validation sign out a different account',async()=>{
    const storage=tokens();storage.setItem('studycompass.auth',JSON.stringify(session()));const other={...user,id:'d7c1c0de-0000-4000-8000-000000000002',email:'other@example.test'};
    let finish:((response:Response)=>void)|undefined;
    const auth=new SupabaseAuth(config,storage,async input=>String(input).includes('/token')?Response.json(session(other)):new Promise<Response>(resolve=>{finish=resolve;}));auths.push(auth);
    const startup=auth.start();await vi.waitFor(()=>expect(finish).toBeDefined());await auth.signIn(other.email,'Strong-password-123');finish!(Response.json({msg:'Invalid JWT'},{status:401}));await startup;
    expect(auth.getSnapshot().user?.id).toBe(other.id);expect(JSON.parse(storage.getItem('studycompass.auth')!).user.id).toBe(other.id);
  });
  it('calls native browser fetch with its global receiver',async()=>{
    vi.stubGlobal('fetch',function(this:unknown){expect(this).toBe(globalThis);return Promise.resolve(Response.json([]));});
    const auth=new FakeAuth();auth.login('native-fetch');
    const cloud=new SupabaseCloud(config,auth,'native-fetch');
    expect(await cloud.pull('0',200,new AbortController().signal)).toEqual([]);
  });
  it('bounds a stalled session lookup and never sends a late expired request',async()=>{
    vi.useFakeTimers();
    try {
      const auth=new FakeAuth();auth.login('stalled');let finish!: (value:{userId:string;token:string})=>void;
      vi.spyOn(auth,'accessIdentity').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
      const fetcher=vi.fn<typeof fetch>();const cloud=new SupabaseCloud(config,auth,'stalled',fetcher);
      const pending=expect(cloud.pull('0',200,new AbortController().signal)).rejects.toMatchObject({kind:'timeout'});
      await vi.advanceTimersByTimeAsync(20_000);await pending;finish({userId:'stalled',token:'private-token'});await Promise.resolve();expect(fetcher).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it('reports database timeout codes without exposing server payload details',async()=>{
    const auth=new FakeAuth();auth.login('timeout');
    const cloud=new SupabaseCloud(config,auth,'timeout',async()=>Response.json({code:'57014',message:'private content',details:'private data'},{status:500}));
    await expect(cloud.push([],new AbortController().signal)).rejects.toMatchObject({kind:'timeout',message:expect.not.stringContaining('private')});
  });
  it('bounds a response body that never finishes after HTTP headers arrive',async()=>{
    vi.useFakeTimers();
    try {
      const auth=new FakeAuth();auth.login('body-stalled');const response=Response.json([]);
      vi.spyOn(response,'json').mockImplementation(()=>new Promise(()=>{}));
      const cloud=new SupabaseCloud(config,auth,'body-stalled',async()=>response);
      const pending=expect(cloud.pull('0',200,new AbortController().signal)).rejects.toMatchObject({kind:'timeout'});
      await vi.advanceTimersByTimeAsync(20_000);await pending;
    } finally { vi.useRealTimers(); }
  });
  it('retains the account cache and reports an uncertain deletion after an upstream failure',async()=>{
    const storage=tokens();storage.setItem('studycompass.auth',JSON.stringify(session()));
    const auth=new SupabaseAuth(config,storage,async input=>String(input).includes('/functions/')?Response.json({message:'Upstream unavailable'},{status:502}):Response.json({user}));auths.push(auth);await auth.start();
    await expect(auth.deleteAccount('Strong-password-123')).rejects.toThrow('could not be confirmed (HTTP 502)');
    expect(auth.getSnapshot().user?.id).toBe(user.id);expect(storage.getItem('studycompass.auth')).not.toBeNull();
  });
  it('registers, signs in, persists sessions, updates a password and signs out immediately offline',async()=>{
    const storage=tokens(); const calls:string[]=[]; let offline=false;
    const fetcher:typeof fetch=async(input,init)=>{const url=String(input);calls.push(url);if(offline)throw new TypeError('offline');
      const body=init?.body?JSON.parse(String(init.body)):{};
      if(url.includes('/token')) {expect(body.email).toBe(user.email);return Response.json(session());}
      if(url.endsWith('/signup')) return Response.json({user,session:null});
      if(url.endsWith('/user'))return Response.json({user});
      if(url.includes('/logout'))return new Response(null,{status:204});
      return Response.json({});};
    const auth=new SupabaseAuth(config,storage,fetcher);auths.push(auth);await auth.start();
    expect(auth.getSnapshot().user).toBeNull();expect((await auth.signUp(user.email,'Strong-password-123')).confirmationRequired).toBe(true);
    await auth.signIn(user.email,'Strong-password-123');expect(auth.getSnapshot().user?.id).toBe(user.id);expect(storage.getItem('studycompass.auth')).toContain('test-refresh');
    await auth.requestReset(user.email);await auth.resendVerification(user.email);await auth.updatePassword('New-password-123');expect(calls.some(c=>c.includes('/recover'))).toBe(true);
    const switched=vi.spyOn(auth,'accessIdentity').mockResolvedValueOnce({userId:'switched-account',token:'different-account-token'});
    await expect(auth.updatePassword('Do-not-change-another-account')).rejects.toThrow('account changed');switched.mockRestore();
    const switchedDeletion=vi.spyOn(auth,'accessIdentity').mockResolvedValueOnce({userId:'switched-account',token:'different-account-token'});await expect(auth.deleteAccount('Do-not-delete-another-account')).rejects.toThrow('account changed');switchedDeletion.mockRestore();
    auth.dispose();const restarted=new SupabaseAuth(config,storage,fetcher);auths.push(restarted);await restarted.start();expect(restarted.getSnapshot().user?.id).toBe(user.id);
    offline=true;const signingOut=restarted.signOut();expect(restarted.getSnapshot().user).toBeNull();expect(storage.getItem('studycompass.auth')).toBeNull();await signingOut;
    expect(restarted.getSnapshot().error).toContain('Signed out on this device');
  });
  it('opens a previously authenticated account cache offline without granting cloud access to an expired token',async()=>{
    const storage=tokens();storage.setItem('studycompass.auth',JSON.stringify({...session(),expires_at:1}));
    const auth=new SupabaseAuth(config,storage,async()=>{throw new TypeError('offline');},()=>false);auths.push(auth);await auth.start();
    expect(auth.getSnapshot().user?.id).toBe(user.id);expect(auth.getSnapshot().error).toContain('Offline');
    await auth.signOut();expect(auth.getSnapshot().user).toBeNull();
  });
  it('clears a server-invalidated session and rejects access after logout',async()=>{
    const storage=tokens();storage.setItem('studycompass.auth',JSON.stringify(session()));
    const auth=new SupabaseAuth(config,storage,async input=>String(input).includes('/logout')?new Response(null,{status:204}):Response.json({msg:'Invalid JWT',code:'bad_jwt'},{status:401}));auths.push(auth);await auth.start();
    expect(auth.getSnapshot().user).toBeNull();await expect(auth.accessIdentity()).rejects.toThrow('Sign in');
  });
  it('rejects privileged keys, insecure remote URLs and unclean callbacks',()=>{
    expect(()=>validateSupabaseConfig(config.url,'sb_secret_private',config.redirectUrl)).toThrow('privileged');
    const key=`e30.${Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')}.signature`;
    expect(()=>validateSupabaseConfig(config.url,key,config.redirectUrl)).toThrow('anon');
    expect(()=>validateSupabaseConfig('http://project.example',config.publishableKey,config.redirectUrl)).toThrow('HTTPS');
    expect(()=>validateSupabaseConfig(config.url,config.publishableKey,`${config.redirectUrl}?token=x`)).toThrow('clean');
    const callback='https://tbhrobrecht.github.io/study-compass/';
    expect(()=>validateProductionConfig('', '', callback, '/study-compass/')).toThrow('requires');
    expect(()=>validateProductionConfig(config.url,config.publishableKey,callback,'/study-compass/')).toThrow('hosted');
    expect(()=>validateProductionConfig('https://example.supabase.co',config.publishableKey,callback,'/wrong/')).toThrow('base path');
    expect(validateProductionConfig('https://example.supabase.co',config.publishableKey,callback,'/study-compass/').redirectUrl).toBe(callback);
  });
});

class FakeAuth implements AuthPort {
  state:AuthSnapshot={ready:true,user:null,recovery:false,error:null};listeners=new Set<()=>void>();
  getSnapshot=()=>this.state;subscribe=(f:()=>void)=>{this.listeners.add(f);return()=>{this.listeners.delete(f);};};
  login(id:string){this.state={...this.state,user:{id,email:`${id}@example.test`,verified:true}};this.listeners.forEach(f=>f());}
  async start(){}async signUp(){return{confirmationRequired:true};}async signIn(){}async signOut(){this.state={...this.state,user:null};this.listeners.forEach(f=>f());}async requestReset(){}async resendVerification(){}async updatePassword(){}async deleteAccount(){await this.signOut();}async accessIdentity(){return{userId:this.state.user!.id,token:'token'};}dispose(){}
}
describe('account scope isolation and guest migration',()=>{
  it('revokes old scopes on logout/switch and seals a migrated guest copy privately without deleting it',async()=>{
    const registry=tokens();const profiles=new Profiles(registry);const guestName=`guest-test-${crypto.randomUUID()}`;registry.setItem('studycompass.profiles',JSON.stringify({guest:guestName,claimed:{}}));
    const auth=new FakeAuth();const cloud={pull:async()=>[],push:async()=>[]};const runtime=new StudyRuntime(profiles,auth,()=>cloud,()=>false);
    const names=[guestName,profiles.account('account-a'),profiles.account('account-b')];
    try {
      await runtime.start();const guest=runtime.getSnapshot().storage!;await guest.saveSubject({id:'s',name:'Private guest'});
      auth.login('account-a');await expect(guest.load()).rejects.toThrow('no longer active');
      const source=(await runtime.guestSource())!;const account=runtime.getSnapshot().storage!;const local=runtime.getSnapshot().sync!.local;const preview=await local.preview(source.data);
      await runtime.mergeGuest(source,{},preview.expected);expect((await account.load()).subjects[0].name).toBe('Private guest');expect((await local.db.syncFlags.get(`migration:${guestName}`))?.value).toBe('pending');
      await auth.signOut();names.push(profiles.guest());await expect(account.load()).rejects.toThrow('no longer active');expect((await runtime.getSnapshot().storage!.load()).subjects).toHaveLength(0);
      auth.login('account-b');expect((await runtime.getSnapshot().storage!.load()).subjects).toHaveLength(0);expect((await runtime.guestSource())!.data.subjects).toHaveLength(0);
      auth.login('account-a');expect((await runtime.getSnapshot().storage!.load()).subjects).toHaveLength(1);
      const original=new DexieStorage(new StudyDatabase(guestName));expect((await original.load()).subjects).toHaveLength(1);original.revoke();
      await auth.signOut();const laterGuest=runtime.getSnapshot().storage!;await laterGuest.saveSubject({id:'later',name:'Later guest work'});auth.login('account-a');
      const later=(await runtime.guestSource())!;expect(later.name).toBe(laterGuest.db.name);expect(later.data.subjects[0].name).toBe('Later guest work');
      const laterPreview=await runtime.getSnapshot().sync!.local.preview(later.data);await runtime.mergeGuest(later,{},laterPreview.expected);names.push(profiles.guest());expect((await runtime.getSnapshot().storage!.load()).subjects).toHaveLength(2);
    } finally {runtime.dispose();for(const name of names)await new StudyDatabase(name).delete();}
  });
});

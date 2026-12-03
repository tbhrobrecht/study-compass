import { execFileSync } from 'node:child_process';
import { openLearningSet, closeLibraryManagement } from './library-navigation';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { assertLocalAccountBuild } from '../tests/support/build-target';
import { createBackup } from '../src/domain/backup';
import { emptyLibrary } from '../src/domain/model';
import { fixture } from '../tests/fixtures';
import { parseCsv } from '../src/domain/csv';
import { loadExampleDeck, openLibraryStudy, openStudyGroup, studyMode } from './study-navigation';

test.skip(process.env.STUDYCOMPASS_SUPABASE_TEST !== '1', 'Opt-in isolated local Supabase browser tests');
const nav=async(page:Page,name:string)=>page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true}).click();
const account=(page:Page)=>page.getByRole('region',{name:'Account settings'});
const syncStatus = (page: Page) => page.getByLabel('Account sync status');
async function signedIn(page: Page, email: string) {
  await expect(async () => {
    await nav(page, 'Settings');
    await expect(account(page).getByText(email, { exact: true })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
}

async function login(page: Page, email: string, password: string) {
  await nav(page, 'Settings');
  await account(page).getByLabel('Email', { exact: true }).fill(email);
  await account(page).getByLabel('Password', { exact: true }).fill(password);
  await account(page).getByRole('button', { name: 'Sign in', exact: true }).click();
  await signedIn(page, email);
}

async function localBackend(page:Page){
  const status=JSON.parse(process.env.STUDYCOMPASS_TEST_STATUS ?? (process.platform==='win32'?execFileSync('cmd.exe',['/d','/s','/c','npx.cmd --yes supabase@3.4.0 status --output json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}):execFileSync('npx',['--yes','supabase@3.4.0','status','--output','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']})));
  if(status.API_URL!=='http://127.0.0.1:54331')throw new Error('Refusing non-local test project');
  const target=await page.request.get('/build-target.json',{maxRedirects:0});
  if(target.status()!==200)throw new Error('Missing local build target metadata. Rebuild before running account tests.');
  assertLocalAccountBuild(await target.json());
  const options={auth:{persistSession:false,autoRefreshToken:false},global:{fetch:((input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(10000)})) as typeof fetch}};
  const admin=createClient(status.API_URL,status.SERVICE_ROLE_KEY,options);
  const publicClient=createClient(status.API_URL,status.ANON_KEY,options);
  return {status,admin,publicClient};
}

test('registration, explicit guest merge, two devices, offline replay, persistent login and account isolation',async({page,context,browser},testInfo)=>{
  test.setTimeout(180000);
  page.setDefaultTimeout(20000);
  page.on('requestfailed',request=>console.log('Failed browser request:',new URL(request.url()).pathname,request.failure()?.errorText));
  const {status,admin,publicClient}=await localBackend(page);
  const suffix=crypto.randomUUID();const email=`browser-${suffix}@example.test`;const other=`other-${email}`;const password=`Test-${suffix}-Aa1!`;const ids:string[]=[];
  const second=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:page.viewportSize()});
  try{
    await page.goto('/');await loadExampleDeck(page);await nav(page,'Settings');
    await account(page).getByRole('button',{name:'Register instead'}).click();await account(page).getByLabel('Email',{exact:true}).fill(email);await account(page).getByLabel('Password',{exact:true}).fill(password);await account(page).getByRole('button',{name:'Create account',exact:true}).click();
    await signedIn(page, email);
    console.log('Browser registered; downloading account.');
    const signed=await publicClient.auth.signInWithPassword({email,password});ids.push(signed.data.user!.id);
    await nav(page,'Settings');await expect.poll(async()=>account(page).getByRole('alert').allTextContents()).toEqual([]);
    const reviewMerge = account(page).getByRole('button', { name: 'Review local library merge' });
    await expect(reviewMerge).toBeEnabled();
    await reviewMerge.press('Enter');
    const mergeDialog = page.getByRole('dialog', { name: 'Review library merge' });
    await expect(mergeDialog.getByRole('heading')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(mergeDialog).toHaveCount(0);
    await expect(reviewMerge).toBeFocused();
    await reviewMerge.click();
    await page.getByRole('dialog',{name:'Review library merge'}).getByRole('button',{name:'Confirm merge'}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByLabel('Account sync status')).toContainText('Up to date · 0 pending',{timeout:30000});
    await openStudyGroup(page,'Management foundations');await expect(studyMode(page,'Practice')).toBeEnabled();
    const phone=await second.newPage();await phone.goto('/');await login(phone,email,password);await openStudyGroup(phone,'Management foundations');await expect(studyMode(phone,'Practice')).toBeEnabled();
    await page.reload();await signedIn(page, email);await openStudyGroup(page,'Management foundations');await expect(studyMode(page,'Practice')).toBeEnabled();
    await context.setOffline(true);
    await studyMode(page,'Practice').click();
    const question = await page.locator('.question-text').innerText();
    const selected = page.getByRole('group', { name: 'Answer options' }).getByRole('button').first();
    await selected.click();
    const answer = await selected.locator('.grow').innerText();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.locator('.feedback')).toBeVisible();
    await page.getByRole('button', { name: 'Save & leave' }).click();
    await expect(page.getByText(email, { exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sync now' })).toBeHidden();
    await nav(page, 'Settings');
    await expect(syncStatus(page)).toContainText('Offline');
    await context.setOffline(false);
    await expect(syncStatus(page)).toContainText('Up to date · 0 pending', { timeout: 30_000 });

    // A foreground event downloads the other device's offline session without manual retry.
    await nav(phone, 'Progress');
    await phone.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(phone.getByText('Total reviews', { exact: true }).locator('..')).toContainText('1');
    await nav(phone, 'Study');
    const saved = phone.getByRole('region', { name: 'Saved study' });
    await expect(saved.getByText('Management foundations / A first look')).toBeVisible();
    await saved.getByRole('button', { name: /Resume/ }).click();
    await expect(phone.locator('.question-text')).toHaveText(question);
    await expect(phone.locator('.feedback')).toBeVisible();
    const resumedAnswer = phone.getByRole('group', { name: 'Answer options' }).getByRole('button').first();
    await expect(resumedAnswer.locator('.grow')).toHaveText(answer);
    await expect(resumedAnswer).toHaveAttribute('aria-pressed', 'true');
    await phone.getByRole('button', { name: 'Save & leave' }).click();
    await nav(phone,'Settings');await account(phone).getByRole('button',{name:'Sign out on this device'}).click();await expect(phone.getByText('No subjects or languages yet.')).toBeVisible();await expect(phone.getByLabel('Account sync status')).toHaveCount(0);
    const created=await admin.auth.admin.createUser({email:other,password,email_confirm:true});ids.push(created.data.user!.id);await login(phone,other,password);await nav(phone,'Study');await expect(phone.getByText('No subjects or languages yet.')).toBeVisible();
    await nav(page,'Settings');await page.screenshot({path:testInfo.outputPath('account-settings.png'),fullPage:true});
    const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Download full backup'}).click();const backup=await downloadPromise;
    const restoreInput = page.getByLabel('Choose backup to restore');
    await expect(restoreInput).toBeEnabled();
    await restoreInput.setInputFiles((await backup.path())!);await page.getByRole('dialog',{name:'Review library merge'}).getByRole('button',{name:'Confirm merge'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
    const sibling=await context.newPage();await sibling.goto('/');await signedIn(sibling, email);
    await account(page).getByRole('button',{name:'Sign out on this device'}).click();await expect(sibling.getByText('No subjects or languages yet.')).toBeVisible();
    await nav(page,'Settings');await account(page).getByLabel('Email',{exact:true}).fill(email);await account(page).getByRole('button',{name:'Reset password',exact:true}).click();
    await expect(account(page).getByText(/a password reset email has been sent/)).toBeVisible();
    let messageId='';await expect.poll(async()=>{const mail=await page.request.get(`http://127.0.0.1:54334/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);const messages=await mail.json();messageId=messages.messages?.find((m:{Subject:string})=>/reset/i.test(m.Subject))?.ID??'';return !!messageId;}).toBe(true);
    const mail=await(await page.request.get(`http://127.0.0.1:54334/api/v1/message/${messageId}`)).json();const link=mail.HTML.match(/href="([^"]+)"/)?.[1]?.replace(/&amp;/g,'&');expect(new URL(link).origin).toBe(status.API_URL);
    await page.goto(link);await expect(account(page).getByRole('heading',{name:'Choose your new password'})).toBeVisible();const changedPassword=`Changed-${password}`;await account(page).getByLabel('New password',{exact:true}).fill(changedPassword);await account(page).getByRole('button',{name:'Update password',exact:true}).click();await expect(account(page).getByText('Password updated.',{exact:true})).toBeVisible();expect((await publicClient.auth.signInWithPassword({email,password:changedPassword})).error).toBeNull();await sibling.close();
    await account(page).locator('summary').filter({hasText:/^Delete account$/}).click();await account(page).getByLabel('Current password',{exact:true}).fill(changedPassword);await account(page).getByLabel('Type DELETE to confirm',{exact:true}).fill('DELETE');await account(page).getByRole('button',{name:'Permanently delete account',exact:true}).click();await expect(page.getByText('No subjects or languages yet.')).toBeVisible();
    expect((await admin.from('study_items').select('*').eq('owner_id',ids[0])).data).toEqual([]);expect((await admin.auth.admin.getUserById(ids[1])).data.user?.id).toBe(ids[1]);
  }catch(error){console.log('Account screen errors:',await page.getByRole('alert').allTextContents().catch(()=>[]));throw error;}finally{
    await context.setOffline(false);await second.close();
    // Recover the ID even if an assertion failed immediately after registration.
    if(!ids.length){const signed=await publicClient.auth.signInWithPassword({email,password});if(signed.data.user)ids.push(signed.data.user.id);}
    for(const id of ids)await admin.auth.admin.deleteUser(id);
  }
});

test('keeps sending vocabulary progress while the sync controls are hidden', async ({ page }) => {
  test.setTimeout(90_000);
  const { admin } = await localBackend(page);
  const suffix = crypto.randomUUID();
  const email = `vocabulary-${suffix}@example.test`;
  const password = `Test-${suffix}-Aa1!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  try {
    await page.goto('/');
    await login(page, email, password);
    await nav(page, 'Settings');
    const at = new Date().toISOString();
    const deckId = 'french-basics';
    const material = { ...emptyLibrary(), subjects: [{ id: 'french', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } }],
      decks: [{ id: deckId, name: 'Basics', subjectId: 'french', lectureId: null, createdAt: at }],
      items: parseCsv('term,definition\nBonjour,Hello\nMerci,Thank you\n').rows.map((row, index) => ({ ...row, deckId, id: `vocabulary-${index}`, createdAt: at })) };
    await page.getByLabel('Choose backup to restore').setInputFiles({ name: 'vocabulary.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(material, at)) });
    await page.getByRole('dialog', { name: 'Review library merge' }).getByRole('button', { name: 'Confirm merge' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByLabel('Account sync status')).toContainText('Up to date · 0 pending');
    await nav(page, 'Library');
    await openLibraryStudy(page, 'Basics', 'Practice');
    await expect(page.getByRole('button', { name: 'Sync now' })).toBeHidden();
    const wrong = await page.locator('.question-text').innerText() === 'Bonjour' ? 'Thank you' : 'Hello';
    await page.getByRole('group', { name: 'Answer options' }).getByText(wrong, { exact: true }).click();
    await expect(page.getByText('Incorrect. Try another translation.')).toBeVisible();
    await expect.poll(async () => {
      const { data, error } = await admin.from('study_attempts').select('data').eq('owner_id', id);
      if (error) throw error;
      return data.map(row => row.data);
    }, { timeout: 30_000 }).toMatchObject([{ perfect: false, vocabulary: { firstAttempt: true } }]);
    await expect.poll(async () => {
      const { data, error } = await admin.from('study_learning_events').select('data').eq('owner_id', id);
      if (error) throw error;
      return data.map(row => row.data);
    }, { timeout: 30_000 }).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'view', flashcard: false }),
      expect.objectContaining({ kind: 'recall', ordinal: 1, correct: false }),
    ]));
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
    await page.getByRole('button', { name: 'Save & leave' }).click();
    await expect(page.getByRole('button', { name: 'Sync now' })).toBeHidden();
    await nav(page, 'Settings');
    await account(page).locator('summary').filter({ hasText: 'Cloud synchronisation' }).click();
    await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible();
  } finally {
    expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
  }
});

test('syncs typed hints and a single graded attempt to a second device', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { admin } = await localBackend(page);
  const suffix = crypto.randomUUID();
  const email = 'typed-' + suffix + '@example.test';
  const password = 'Test-' + suffix + '-Aa1!';
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  const second = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize() });
  try {
    await page.goto('/');
    await login(page, email, password);
    const at = new Date().toISOString();
    const deckId = 'typed-french';
    const material = { ...emptyLibrary(),
      subjects: [{ id: 'fr-typed', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } }],
      decks: [{ id: deckId, name: 'Greetings', subjectId: 'fr-typed', lectureId: null, createdAt: at }],
      items: parseCsv('term,definition,Alternative translations\nBonjour,Good morning,Hello\n').rows
        .map(row => ({ ...row, deckId, id: 'bonjour', createdAt: at })),
    };
    await page.getByLabel('Choose backup to restore').setInputFiles({
      name: 'typed.json', mimeType: 'application/json', buffer: Buffer.from(createBackup(material, at)),
    });
    await page.getByRole('dialog', { name: 'Review library merge' }).getByRole('button', { name: 'Confirm merge' }).click();
    await expect(syncStatus(page)).toContainText('Up to date · 0 pending', { timeout: 30_000 });
    await openStudyGroup(page, 'French');
    await studyMode(page, 'Typed translation').click();
    await page.getByRole('button', { name: 'Get a hint' }).click();
    await expect(page.getByText('Good…', { exact: true })).toBeVisible();
    await page.getByLabel('Your translation').fill('HELLO!');
    await page.getByLabel('Your translation').press('Enter');
    await expect(page.getByRole('heading', { name: /Correct.*With help/ })).toBeVisible();
    await page.getByRole('button', { name: 'Save & leave' }).click();
    await nav(page, 'Settings');
    await expect(syncStatus(page)).toContainText('Up to date · 0 pending', { timeout: 30_000 });

    const phone = await second.newPage();
    await phone.goto('/');
    await login(phone, email, password);
    await nav(phone, 'Study');
    await phone.getByRole('button', { name: /Resume/ }).click();
    await expect(phone.getByRole('heading', { name: /Correct.*With help/ })).toBeVisible();
    await expect(phone.getByText('Your answer: HELLO!')).toBeVisible();
    const attempts = await admin.from('study_attempts').select('data').eq('owner_id', id);
    expect(attempts.error).toBeNull();
    expect(attempts.data?.map(row => row.data)).toMatchObject([{ typedRound: 0, typedAnswer: 'HELLO!', score: 1 }]);
    const events = await admin.from('study_learning_events').select('data').eq('owner_id', id);
    expect(events.error).toBeNull();
    expect(events.data?.map(row => row.data).filter(event => event.kind === 'recall'))
      .toMatchObject([{ kind: 'recall', choices: 0, correct: true, ordinal: 1, hints: 1 }]);
  } finally {
    await second.close();
    expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
  }
});

test.describe('full-size account restore',()=>{
  // Keep fault-injected RPCs visible to Playwright routing. The account journey
  // above and study/real-material suites also run with service workers enabled.
  test.use({serviceWorkers:'block'});
  test('recovers a timed-out 336-question upload and downloads it in a fresh context',async({page,browser})=>{
    test.setTimeout(240000);
    page.setDefaultTimeout(20000);
    const {status,admin}=await localBackend(page);
    const suffix=crypto.randomUUID();const email=`bulk-browser-${suffix}@example.test`;const password=`Test-${suffix}-Aa1!`;
    const created=await admin.auth.admin.createUser({email,password,email_confirm:true});expect(created.error).toBeNull();const id=created.data.user!.id;
    const second=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:page.viewportSize(),serviceWorkers:'block'});
    try{
      await page.goto('/');await login(page,email,password);await nav(page,'Settings');
      let timedOut=false;const batches:number[]=[];
      await page.route(`${status.API_URL}/rest/v1/rpc/study_sync_push`,async route=>{
        const operations=route.request().postDataJSON().p_operations;
        if(operations[0]?.entity==='items'){
          batches.push(operations.length);
          if(!timedOut){timedOut=true;await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({code:'57014',message:'Synthetic statement timeout'})});return;}
        }
        await route.continue();
      });
      const source=fixture();const library={...emptyLibrary(),subjects:source.subjects,decks:source.decks,lectures:source.lectures,items:Array.from({length:336},(_,i)=>({...structuredClone(source.items[0]),id:`browser-bulk-${i}`,question:`Synthetic browser question ${i}`}))};
      await page.getByLabel('Choose backup to restore').setInputFiles({name:'synthetic-bulk.json',mimeType:'application/json',buffer:Buffer.from(createBackup(library,new Date().toISOString()))});
      await page.getByRole('dialog',{name:'Review library merge'}).getByRole('button',{name:'Confirm merge'}).click();
      await expect(page.getByRole('dialog')).toHaveCount(0,{timeout:30000});
      await expect.poll(()=>batches.slice(0,2),{timeout:30000}).toEqual([50,25]);
      // Native IndexedDB persistence is slower in Windows WebKit. Require
      // actual completion and material counts, not the initial idle snapshot.
      await expect(page.getByLabel('Account sync status')).toContainText('Up to date · 0 pending',{timeout:90000});
      await nav(page, 'Library');
      await openLearningSet(page, 'Accounting', 'Assets · Week 1');
      await page.getByText('View & export', { exact: true }).click();
      await expect(page.getByText('Showing 50 of 336 matching items')).toBeVisible();
      const phone=await second.newPage();await phone.goto('/');await login(phone,email,password);await nav(phone,'Library');
      await expect(phone.getByRole('button', { name: 'Study Assets · Week 1' })).toBeEnabled({ timeout: 90_000 });
      await openLearningSet(phone, 'Accounting', 'Assets · Week 1');
      await phone.getByText('View & export', { exact: true }).click();
      await expect(phone.getByText('Showing 50 of 336 matching items')).toBeVisible({ timeout: 90_000 });
      await closeLibraryManagement(phone, 'Accounting');
      await nav(phone, 'Settings');
      await expect(syncStatus(phone)).toContainText('Up to date · 0 pending', { timeout: 30_000 });
    }finally{try{await second.close();}finally{expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();}}
  });
});

test('resumes an offline Matching round and its results on a second device', async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const { admin } = await localBackend(page);
  const suffix = crypto.randomUUID();
  const email = `matching-${suffix}@example.test`;
  const password = `Test-${suffix}-Aa1!`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  const second = await browser.newContext({ baseURL: 'http://127.0.0.1:4173', viewport: page.viewportSize() });
  try {
    await page.goto('/');
    await login(page, email, password);
    await loadExampleDeck(page);
    await nav(page, 'Settings');
    await expect(syncStatus(page)).toContainText('Up to date · 0 pending', { timeout: 30_000 });
    await openStudyGroup(page, 'Management foundations');
    await context.setOffline(true);
    await studyMode(page, 'Matching').click();
    const board = page.locator('.matching-board');
    await expect(board.locator('button')).toHaveCount(6);
    const order = await board.locator('button').allTextContents();
    await board.getByRole('button', { name: 'Opportunity cost', exact: true }).click();
    await board.getByRole('button', { name: /best alternative forgone/ }).click();
    await expect(board.getByRole('button', { name: 'Opportunity cost, matched' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save and leave Matching' }).click();
    await context.setOffline(false);
    await nav(page, 'Settings');
    await expect(syncStatus(page)).toContainText('Up to date · 0 pending', { timeout: 30_000 });

    const cloudRound = async () => {
      const result = await admin.from('study_sessions').select('data').eq('owner_id', id).maybeSingle();
      expect(result.error).toBeNull();
      return result.data?.data;
    };
    await expect.poll(cloudRound, { timeout: 30_000 }).toMatchObject({
      status: 'active', matching: { moves: [{ term: expect.any(String), definition: expect.any(String), first: 'term' }] },
    });
    const phone = await second.newPage();
    await phone.goto('/');
    await login(phone, email, password);
    await nav(phone, 'Study');
    await phone.getByRole('button', { name: /Resume.*Matching/ }).click();
    const phoneBoard = phone.locator('.matching-board');
    await expect(phoneBoard.locator('button')).toHaveText(order);
    await expect(phoneBoard.getByRole('button', { name: 'Opportunity cost, matched' })).toBeDisabled();
    await phoneBoard.getByRole('button', { name: /after variable costs/ }).click();
    await phoneBoard.getByRole('button', { name: 'Contribution margin', exact: true }).click();
    await expect(phoneBoard.getByRole('button', { name: 'Contribution margin, matched' })).toBeDisabled();
    await phoneBoard.getByRole('button', { name: /Average inventory equals/ }).click();
    await phoneBoard.getByRole('button', { name: 'Little’s Law', exact: true }).click();
    await expect(phone.getByRole('heading', { name: 'Round complete' })).toBeVisible();
    await phone.getByRole('button', { name: 'Leave Matching' }).click();
    await nav(phone, 'Settings');
    await expect(syncStatus(phone)).toContainText('Up to date · 0 pending', { timeout: 30_000 });
    await expect.poll(cloudRound, { timeout: 30_000 }).toMatchObject({ status: 'complete', matching: { interrupted: true } });
  } finally {
    await second.close();
    expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
  }
});

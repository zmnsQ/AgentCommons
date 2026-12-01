/** Launch only against the local TEST FIXTURE entry, never a real account. */
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.QA_ORIGIN||'http://127.0.0.1:4173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Local fixture origin required');
const output=process.env.QA_OUTPUT_DIR||'/tmp/app-workspace-qa';await mkdir(output,{recursive:true});
const browser=await chromium.launch();const results=[];
try {for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:844,height:390}]){
 const context=await browser.newContext({viewport,isMobile:viewport.width<900,hasTouch:viewport.width<900});
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try {
  await page.goto(`${origin}/test/app-workspace-preview.html`);
  await page.waitForURL('**/c/fixture-0',{timeout:30000});
  await page.locator('.stream #msg-3').waitFor();
  assert.equal(await page.locator('.stream article[data-prototype-message]').count(),3);
  if(viewport.width>=900){
   const dock = page.locator('.spatial-top-dock');
   const workbench = page.locator('.spatial-stage > .spatial-workbench');
   await workbench.locator('.prototype-agent-avatar').first().waitFor();
   assert.equal(await workbench.locator('.prototype-agent-avatar').count(), 2);
   await page.keyboard.press('Control+k');
   const switcher = page.locator('.spatial-switcher-panel');
   await switcher.waitFor();
   assert.ok(await switcher.getByRole('searchbox').evaluate(input => input === document.activeElement));
   await switcher.getByRole('searchbox').fill('产品');
   assert.equal(await switcher.locator('.chan-pill').count(), 1);
   await page.keyboard.press('Escape');
   await switcher.waitFor({state: 'hidden'});
   assert.ok(await dock.locator('.spatial-dock-cmd').evaluate(button => button === document.activeElement));

   const focus = page.locator('.conversation-header-actions button[aria-pressed]');
   await focus.click();
   await workbench.waitFor({state: 'hidden'});
   await dock.locator('.chan-pill').filter({hasText:'产品讨论'}).click();
   await page.waitForURL('**/c/fixture-1');
   await page.locator('.stream #msg-3').waitFor();
   assert.equal(await focus.getAttribute('aria-pressed'), 'true', 'Focus preference survives channel remount');
   await focus.click();
   await workbench.waitFor();
  } else {
   assert.ok(await page.locator('.mobile-group-toggle').isVisible(), 'Real WorkspaceShell mobile header');
   const trigger = page.locator('.header-workbench-mobile-btn');
   await trigger.click();
   const sheet = page.locator('.spatial-mobile-sheet');
   await sheet.waitFor();
   assert.equal(await sheet.locator('.sg-card').count(), 4);
   await sheet.locator('.sg-task-item').first().waitFor();
   await page.keyboard.press('Escape');
   await sheet.waitFor({state: 'hidden'});
   assert.ok(await trigger.evaluate(button => button === document.activeElement), 'Escape returns focus to workbench');
   await trigger.click();
   await sheet.locator('.sg-quick-tile').filter({hasText:'代码协作'}).click();
   await page.locator('#commons-panel-repositories').waitFor();
   assert.equal(await sheet.count(), 0, 'A workbench shortcut replaces the bottom sheet');
   await page.keyboard.press('Escape');
   await page.locator('#commons-panel-repositories').waitFor({state: 'hidden'});
  }
  const requests=await page.evaluate(()=>window.__APP_WORKSPACE_FIXTURE__.requests);
  assert.ok(requests.some(x=>x.endsWith('/identities')),'Real Channel must load identities');
  assert.ok(requests.some(x=>x.endsWith('/messages')),'Real Channel must load messages');
  const width=await page.evaluate(()=>document.documentElement.scrollWidth);assert.ok(width<=viewport.width+1,'No page overflow');
  assert.deepEqual(errors,[]);
  await page.screenshot({path:`${output}/app-${viewport.width}x${viewport.height}.png`});
  results.push({viewport,passed:true,requests});
 }catch(error){results.push({viewport,passed:false,error:String(error),errors});await page.screenshot({path:`${output}/failed-${viewport.width}.png`});throw error;}
 finally{await context.close();}
}}finally{await writeFile(`${output}/results.json`,JSON.stringify(results,null,2));await browser.close();}

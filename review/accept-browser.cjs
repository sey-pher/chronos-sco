'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const origin = 'http://127.0.0.1:53181';
const base = origin + '/api/chronos-sco/v1/';
const password = fs.readFileSync(0,'utf8').trim();
assert.ok(password.length >= 16, 'Supply the local reader password on stdin');
const results = [];

async function fresh(browser, fn, delayScript=false) {
  const context = await browser.newContext({httpCredentials:{origin,username:'ScoReader',password},serviceWorkers:'block'});
  const errors = [], previews = [], documents = [];
  let release, scriptRequested, held=false;
  const gate = new Promise(resolve => {release=resolve;});
  const waiting = new Promise(resolve => {scriptRequested=resolve;});
  try {
    await context.route('**/*',async route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin!==origin || request.method()!=='GET'){
        errors.push('Unexpected request: '+request.method());return route.abort();
      }
      if(request.isNavigationRequest())documents.push(url.searchParams.get('case'));
      if(url.pathname.endsWith('/rescue-preview'))previews.push(url.searchParams.get('case'));
      if(delayScript && !held && url.pathname.endsWith('/rescue.js')){
        held=true;scriptRequested();await gate;
      }
      await route.continue().catch(e=>{if(!/closed|abort|Invalid InterceptionId/i.test(e.message))throw e;});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('response',r=>{if(r.status()>=400 && r.status()!==401)errors.push(r.status()+' '+new URL(r.url()).pathname);});
    await fn(page,{release,waiting,previews,documents});
    assert.deepEqual(errors,[]);
  }finally{release();await context.close();}
}
const decisions={'no-impact':'Keep the order plan',critical:'Revise the plan before packing',severe:'Do not approve this plan'};
async function firstClick(browser,example,delayed){
  await fresh(browser,async(page,{release,waiting,previews,documents})=>{
    await page.goto(base+'rescue.html',{waitUntil:delayed?'commit':'load'});
    if(delayed)await Promise.race([waiting,page.waitForRequest(r=>r.url().endsWith('/rescue.js'),{timeout:10000})]);
    await page.locator('#case').selectOption(example);
    const button=page.getByRole('button',{name:'Try alternative',exact:true});
    await button.waitFor();
    const bounds=await button.boundingBox();
    const navigation=delayed?page.waitForRequest(r=>r.isNavigationRequest()):null;
    await page.mouse.click(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    if(navigation)await navigation;
    release();
    await page.locator('#result').waitFor({state:'visible'});
    assert.equal(await page.locator('#decision').innerText(),decisions[example]);
    assert.deepEqual(previews,[example]);
    assert.deepEqual(documents,delayed?[null,example]:[null]);
    results.push({check:'first-click',example,delayed,requests:previews.length});
  },delayed);
}
async function tour(browser){
  await fresh(browser,async page=>{
    const read=id=>page.locator('#'+id).innerText();
    const expectText=(id,text)=>page.waitForFunction(([id,text])=>document.getElementById(id)?.innerText.trim()===text,[id,text]);
    await page.goto(base+'dashboard');
    await expectText('kpi-ratio','54 of 111 lots');
    const next=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/next-lot/PART004'));
    await page.locator('#case-open').click();
    const reply=await next;assert.equal(reply.status(),200);
    const {lot}=await reply.json();
    assert.equal(lot.quantity,93);assert.equal(lot.id,'7c6c1fec-05e8-4c04-864c-c1be8d6d942e');
    await expectText('quantity','93 units');
    async function openFromPanel(name){await page.goBack();await page.getByRole('link',{name,exact:true}).click();}
    await openFromPanel('Open Resilience Engine');
    await expectText('stable','330 / 400');await expectText('urgent','25 / 25');
    assert.equal(new Set(await page.locator('#urgent-ids li').allTextContents()).size,25);
    assert.match(await read('delta'),/322 identical orders/);
    await openFromPanel('Compare a receipt with RushProof');
    for(const [rule,ready,rivalName,rival,risk] of [
      ['strict','133','RushProof · guarded capacity','133','22'],
      ['inclusive','146','RushProof · public demo','144','57']]){
      await page.locator('#rule').selectOption(rule);
      await expectText('ready',ready);await page.locator('#result').waitFor({state:'visible'});
      assert.match(await read('status'),/Verified receipt/i);
      assert.equal(await read('risk'),risk);assert.equal(await read('protected'),'96');
      assert.equal(await page.locator('#rows tr').filter({hasText:rivalName}).locator('td').first().innerText(),rival);
      if(rule==='inclusive')assert.match(await read('basis'),/101 orders/);
    }
    await openFromPanel('Try Rescue Desk');
    for(const example of Object.keys(decisions)){
      await page.locator('#case').selectOption(example);
      await page.locator('#run').click();
      await page.locator('#result').waitFor({state:'visible'});
      assert.equal(await read('decision'),decisions[example]);
      if(example==='no-impact'){assert.equal(await read('after'),'65 / 83');assert.equal(await read('urgent'),'25 / 25');}
      if(example==='critical'){
        const values=[];
        for(const radio of await page.locator('#choices input').all()){
          await radio.check();values.push(parseInt(await read('after')));assert.equal(await read('urgent'),'25 / 25');assert.equal(await read('over'),'0');
        }
        assert.deepEqual(values.sort((a,b)=>a-b),[53,56,60]);
      }
      if(example==='severe')assert.match(await read('reason'),/PART001.*36.*0/);
      assert.equal(await read('over'),'0');
    }
    results.push({check:'jury-tour',kpi:'54/111',PART004:93,stable:330,urgents:25,strict:[133,133],inclusive:[146,144],critical:[53,56,60],severe:'rejected'});
  });
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BRAVE_PATH||'/usr/bin/brave-browser',headless:true,args:['--no-proxy-server']});
  try{
    for(const delayed of [true,false])for(const example of Object.keys(decisions))await firstClick(browser,example,delayed);
    await tour(browser);console.log(JSON.stringify({passed:true,results},null,2));
  }finally{await browser.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});

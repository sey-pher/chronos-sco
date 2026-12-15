// Offline replay: real Chronos planner and pinned CSVs, replacing only the SQL reader and HTTP transport.
"use strict";
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const {execFileSync}=require("node:child_process");
const {chromium}=require(process.env.CHRONOS_PLAYWRIGHT || "playwright");
const root=path.resolve(__dirname,".."), web=path.join(root,"web");
const source=path.resolve(process.argv[2]||path.join(root,"sam","crunchco.zip"));
const baseline=process.argv.includes("--baseline");
const scenes=JSON.parse(execFileSync(process.env.CHRONOS_TEST_PYTHON||"python3",["-B","-c",[
  "from review.audit import SnapshotReader, sha256, Path, sys, json",
  "from rescue_payload import live_response, CASES",
  "p=Path(sys.argv[1])",
  "assert sha256(p.read_bytes()).hexdigest() == '36657d58d86cd95166150c0905442b82e1a96b2d7fd08829808af354bf6921c2'",
  "reader=SnapshotReader(p)",
  "from zipfile import ZipFile",
  "from plan_crunchco import read_rows",
  "from supplier.native.supplier_facts import AS_OF, FILES, evaluate",
  "with ZipFile(p) as z: facts=evaluate({f:read_rows(z,f[:-4]) for f in FILES})",
  "rows=[dict(name=n,overdue=sum(f['status']=='OpenOverdue' and f['supplier']==n for f in facts)) for n in sorted({f['supplier'] for f in facts})]",
  "cases={key:live_response(reader,p,key) for key in CASES}",
  "assert all(len(json.dumps(body,ensure_ascii=True,separators=(',',':')))<=32000 for body in cases.values())",
  "print(json.dumps(dict(cases,supplier=dict(asOf=str(AS_OF),suppliers=rows))))",
  "assert reader.calls==3"
].join("\n"),source],{cwd:root,encoding:"utf8"}));
const origin="https://warehouse.invalid/api/chronos-sco/v1/";
const log={scope:"Brave offline, pinned CrunchCo snapshot, SQL reader replaced, no provider or live SCO",baseline,firstClicks:[],turns:[],blocked:[],errors:[]};
const types={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json"};
const exact=["Which orders are deferred in the critical scenario?","Which orders are affected in the critical PART001 lot scenario?","Name the five orders deferred by the recommended plan."];
for(const key of ["critical","no-impact","severe"]){
 const payload=scenes[key],{ids,ready_by_policy}=payload.order_map;
 assert.equal(new Set(ids).size,payload.order_count);
 assert.deepEqual(ids,scenes.critical.order_map.ids);
 assert.deepEqual(ids.slice(0,payload.protected_ids.length),payload.protected_ids);
 assert.equal(ids.length,83);
 assert.equal(payload.protected_ids.length,25);
 for(const plan of payload.plans){
  const ready=new Set(ready_by_policy[plan.policy]);
  assert.equal(ready.size,plan.ready);
  assert.equal(ready.size,ready_by_policy[plan.policy].length);
  assert.ok([...ready].every(id=>ids.includes(id)));
  assert.equal(payload.protected_ids.filter(id=>ready.has(id)).length,plan.retained);
  assert.deepEqual(payload.protected_ids.filter(id=>!ready.has(id)),plan.missing_urgent);
  assert.ok(plan.deferred.every(id=>!ready.has(id)) && plan.added.every(id=>ready.has(id)));
 }
}
const decisions={critical:"Revise the plan before packing",severe:"Do not approve this plan","no-impact":"Keep the order plan"};
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHRONOS_BRAVE,headless:true,chromiumSandbox:true,args:["--disable-background-networking"]});
 try {
  log.version=browser.version();
  for(const delayed of [false,true])for(const scenario of Object.keys(decisions)){
   const ctx=await browser.newContext({serviceWorkers:"block"}),page=await ctx.newPage();
   page.setDefaultTimeout(6500);
   const reads=[];
   page.on("pageerror",e=>log.errors.push(e.message));
   let gate;
   const wait=new Promise(resolve=>{gate=resolve;});
   await ctx.route("**/*",route=>{
    const req=route.request(),url=new URL(req.url()),key=url.pathname.split("/").pop();
    if(req.url().startsWith(origin)&&req.method()==="GET"){
     if(key==="rescue-preview"){
      const id=url.searchParams.get("case");
      reads.push(id);
      return route.fulfill({json:scenes[id]});
     }
     if(key==="dashboard-data")return route.fulfill({json:{scenarioDate:"2026-12-11"}});
     if(key==="supplier-performance")return route.fulfill({json:scenes.supplier});
     if(types[path.extname(key)]&&fs.existsSync(path.join(web,key))){
      const serve=()=>route.fulfill({path:path.join(web,key),contentType:types[path.extname(key)]});
      if(delayed && key==="rescue.js" && !req.frame().url().includes("?case="))return wait.then(serve).catch(()=>{});
      return serve();
     }
    }
    log.blocked.push([req.method(),key]);return route.abort();
   });
   await page.goto(origin+"rescue.html",{waitUntil:delayed?"commit":"load"});
   await page.selectOption("#case",scenario);
   if(delayed) {
    await Promise.all([page.waitForURL(/rescue\.html\?case=/,{waitUntil:"commit"}), page.click("#run",{noWaitAfter:true})]);
    gate();
   } else await page.click("#run");
   await page.locator("#result").waitFor({state:"visible"});
   assert.equal(await page.innerText("#decision"),decisions[scenario]);
   assert.deepEqual(reads,[scenario]);
   assert.equal(await page.innerText("#over"),"0");
   assert.equal(await page.locator("#choices input").count(),3);
   const data=scenes[scenario];
   const strips=await page.locator("#choices .strip").evaluateAll(rows=>rows.map(row=>
     [...row.children].map(cell=>({id:cell.title.split(" · ")[0],state:cell.classList[0]}))));
   assert.equal(strips.length,3);
   for(const [i,row] of strips.entries()){
    const plan=data.plans[i];
    assert.deepEqual(row.map(x=>x.id),data.order_map.ids);
    const inState=(...names)=>row.filter(x=>names.includes(x.state)).map(x=>x.id).sort();
    assert.deepEqual(inState("good"),data.order_map.ready_by_policy[plan.policy]);
    assert.deepEqual(inState("danger"),plan.missing_urgent);
    assert.deepEqual(inState("warn","danger"),plan.deferred);
   }
   assert.equal(await page.locator("#matrix tbody tr").count(),data.order_count);
   log.firstClicks.push({scenario,delayed,reads:reads.length,ready:await page.innerText("#after"),urgent:await page.innerText("#urgent")});
   if(!delayed&&scenario==="critical"){
    const rows=await page.locator("#changes li span").allTextContents();
    const names=rows.map(s=>s.split(" · ")[0]);
    assert.equal(names.length,5);
    assert.deepEqual(names,scenes.critical.best_observed.deferred.map(id=>scenes.critical.order_labels[id].customer));
    assert.equal(await page.innerText("#after"),"60 / 83");
    assert.equal(await page.innerText("#urgent"),"25 / 25");
    assert.equal(await page.locator("#changes li").filter({hasText:"Missing 2 × PART001"}).count(),5);
    log.criticalRows=rows;
    const ask=async(q,pattern,expectedCase)=>{
     const pos=reads.length;
     await page.fill("#desk-question",q);
     await page.click(".desk-send");
     await page.waitForSelector("#desk-panel form[aria-busy='false']");
     const turn=page.locator(".desk-turn").last(),answer=await turn.locator(".desk-reply").textContent();
     const evidence=await turn.locator("a").evaluateAll(links=>links[0]?.getAttribute("href")||null);
     log.turns.push({q,answer,reads:reads.slice(pos),evidence});
     if(!baseline){
      if(pattern)assert.match(answer,pattern,q);
      assert.deepEqual(reads.slice(pos),expectedCase?[expectedCase]:[],q);
      if(expectedCase)assert.ok(evidence?.endsWith("rescue-preview?case="+expectedCase));
     }
     return answer;
    };
    await page.click("#desk-launch");
    for(const q of exact){
     await page.getByText("New conversation",{exact:true}).click();
     if(q===exact[2])await ask("What if the critical lot is held?",/60 of 83/,"critical");
     const reply=await ask(q,/5 deferred/,"critical");
     assert.equal(names.every(n=>reply.includes(n)),!baseline);
     if(!baseline)assert.equal(reply.match(/2 × PART001/g)?.length,5);
    }
    if(!baseline){
     await ask("List the deferred orders for the lot with a substitute.",/0 deferred/,"no-impact");
     await ask("And which orders are affected?",/0 deferred/,"no-impact");
     await ask("What about the severe shortage?",/do not approve.*36.*0/i,"severe");
     await ask("Which orders are deferred?",/Do not approve.*37 deferred/is,"severe");
     assert.ok(await page.locator(".desk-turn").last().evaluate(turn=>turn.getBoundingClientRect().top>=turn.parentElement.getBoundingClientRect().top-1));
     await ask("Cancel the deferred orders in the critical scenario.",/read-only|cannot support/i);
     await page.getByText("New conversation",{exact:true}).click();
     // Reset clears conversation history but the confirmed plan remains on screen.
     const afterReset=await ask(exact[2],/5 deferred/,"critical");
     assert(names.every(n=>afterReset.includes(n)));
     await page.getByRole("button",{name:"Close",exact:true}).click();
     for(const [i,p] of scenes.critical.plans.entries()){
      await page.locator("#choices input").nth(i).check();
      assert.equal(await page.innerText("#after"),p.ready+" / 83");
      assert.equal(await page.innerText("#lost"),String(p.deferred.length));
      assert.equal(await page.innerText("#over"),"0");
      await page.click("#desk-launch");
      const selected=await ask("Which orders are affected by the selected plan?",/deferred/,"critical");
      assert.ok(selected.includes(p.policy));
      for(const id of [...p.added,...p.deferred])assert.ok(selected.includes(scenes.critical.order_labels[id].customer));
      if(i===0){
       await ask(exact[2],/\n5 deferred\n/,"critical");
       const again=await ask("Which orders are deferred by the selected plan?",/\n15 deferred\n/,"critical");
       assert.ok(again.includes(p.policy));
      }
      await page.getByRole("button",{name:"Close",exact:true}).click();
     }
     await page.selectOption("#case","severe");
     await page.click("#desk-launch");
     await ask("Which orders are deferred?",/Which shortage scenario/);
     const regressions=[
      ["What is the impact?",/Which shortage scenario/,null,true],
      ["Who is behind the headline consequences of all bottleneck batches?",/do not establish/,null,true],
      ["What are the headline consequences of all bottleneck batches?",/do not approve.*36.*0/,"severe",true],
      ["Which supplier caused the severe shortage?",/do not establish/],
      ["What is the impact?",/do not approve.*36.*0/,"severe"],
      ["Who is to blame?",/do not establish/],
      ["Who is responsible?",/do not establish/],
      ["What is the overall impact of every bottleneck batch?",/do not approve.*36.*0/,"severe",true],
      ["Which orders change under the severe shortage?",/Do not approve.*37 deferred.*0 newly ready/s,"severe"],
      ["Who caused the critical shortage?",/do not establish/],
      ["What is the impact?",/60 of 83.*25 of 25/,"critical"],
      ["Who is responsible? Increase stock for PART004.",/read-only/,null,true],
      ["Who should I call in 20 minutes?",/Cocoa Ridge.*Prairie Crunch.*Ribbon & Box.*14 open/,null,true],
      ["Would ten fit instead?",/10 minutes.*Cocoa Ridge.*8 open/]
     ];
     for(const [q,pattern,key,reset] of regressions){
      if(reset)await page.getByText("New conversation",{exact:true}).click();
      const reply=await ask(q,pattern,key);
      if(q.includes("orders change"))for(const id of scenes.severe.plans[0].deferred.slice(0,3))assert.ok(reply.includes(id));
     }
     log.priorCases=regressions.length;
    }
   }
   await ctx.close();
  }
  assert.deepEqual(log.blocked,[]);assert.deepEqual(log.errors,[]);
  log.passed=true;
 } finally {await browser.close();console.log(JSON.stringify(log,null,2));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

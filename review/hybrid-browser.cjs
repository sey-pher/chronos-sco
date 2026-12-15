"use strict";
// UI acceptance with an intercepted origin. The local Python adapter exercises
// the production bridge/provider, substituting only its external model transport.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require(process.env.CHRONOS_PLAYWRIGHT || "playwright");
const web=path.join(__dirname,"..","web");
const base="https://warehouse.invalid/api/chronos-sco/v1/";
const windows=JSON.parse(fs.readFileSync(path.join(web,"call-windows.json")));
const suppliers={asOf:"2026-03-16",location:"LOC-WARE-001",kpi:"Fixture",cube:"Fixture",
  onTime:20,completed:48,suppliers:Object.keys(windows.minutesBySupplier).map((name,i)=>({name,overdue:i+1,onTime:1,completed:3}))};
const mime={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json"};

async function main(){
  assert.ok(process.env.CHRONOS_BRAVE && process.env.CHRONOS_TEST_PYTHON,"Set the Brave and Python executable paths");
  const browser=await chromium.launch({executablePath:process.env.CHRONOS_BRAVE,headless:true,chromiumSandbox:true,
    args:["--disable-background-networking"]});
  const result={scope:"Brave with intercepted SCO data; real local routing bridge and provider with synthetic model transport",cases:[],projections:[]};
  try {
    const ctx=await browser.newContext({serviceWorkers:"block"}),page=await ctx.newPage();
    const errors=[], rescueQueries=[], network=[];
    page.on("pageerror",err=>errors.push(err.message));
    let behavior="adapter";
    await ctx.route("**/*",async route=>{
      const req=route.request(), url=req.url();
      network.push(req.method()+" "+url);
      if (!url.startsWith(base)) throw Error("Unexpected origin");
      const key=new URL(url).pathname.slice(new URL(base).pathname.length);
      if(req.method()==="POST"){
        assert.equal(key,"assistant-intent");
        assert.equal(req.headers()["x-chronos-desk"],"1");
        assert.ok(req.headers()["content-type"].startsWith("application/json"));
        const projected=req.postDataJSON();
        assert.deepEqual(Object.keys(projected).sort(),["context","cues"]);
        assert.deepEqual(projected.cues,[...new Set(projected.cues)].sort());
        result.projections.push(projected);
        if(behavior==="down")return route.fulfill({status:503,body:"Unavailable"});
        if(behavior==="foreign")return route.fulfill({json:{choice:"call_10"}});
        if(behavior==="wrong_hold")return route.fulfill({json:{choice:"rescue_critical"}});
        if(behavior==="text")return route.fulfill({json:{choice:"humidity_reading",text:"REMOTE TEXT IS NOT AN ANSWER"}});
        if(behavior==="null")return route.fulfill({json:{choice:null}});
        const reply=execFileSync(process.env.CHRONOS_TEST_PYTHON,["-B",path.join(__dirname,"desk_fixture_provider.py")],
          {input:req.postData(),encoding:"utf8",timeout:10000,windowsHide:true});
        return route.fulfill({json:JSON.parse(reply)});
      }
      assert.equal(req.method(),"GET");
      if(key==="dashboard-data")return route.fulfill({json:{scenarioDate:"2026-03-16"}});
      if(key==="rescue-preview"){
        assert.equal(new URL(url).search,"?case=severe");
        rescueQueries.push(url);
        return route.fulfill({json:{name:"Every PART001 lot (stress test)",data_source:"sco-native-inventory",
          demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",order_count:18,protected_ids:["U1","U2"],best_observed:null,
          order_map:{ids:["U1","U2","U4",...Array.from({length:15},(_,i)=>"N"+i)],
            ready_by_policy:{date:["U1","N0","N1","N2","N3","N4","N5"]}},
          plans:[{policy:"date",ready:7,retained:1,units_overallocated:0,added:["N2"],deferred:["U4"]}],
          shortage_proof:[{item:"PART001",need:14,eligible_at_most:3}]}});
      }
      if(key==="supplier-performance") return route.fulfill({json:suppliers});
      if(key==="humidity-status") return route.fulfill({json:{state:"observed",mode:"replay",station:"KTEST",
        observedAt:"2026-03-16T08:00Z",relativeHumidity:77,threshold:80,aboveThreshold:false}});
      const file=key || "index.html";
      if (file.includes("/") || !fs.existsSync(path.join(web,file))) throw Error("Unexpected source: "+file);
      return route.fulfill({body:fs.readFileSync(path.join(web,file)),contentType:mime[path.extname(file)]});
    });
    await page.goto(base);
    await page.locator("#desk-launch").click();
    async function ask(question,expected,projection){
      const before=result.projections.length, size=await page.locator(".desk-turn").count();
      await page.getByLabel("Your question").fill(question);
      await page.getByRole("button",{name:"Send",exact:true}).click();
      await page.waitForFunction(n=>document.querySelectorAll(".desk-turn").length===n+1&&document.querySelector('#desk-panel form')?.getAttribute('aria-busy')==='false',size);
      const turn=page.locator(".desk-turn").last();
      assert.match(await turn.locator(".desk-reply").textContent(),expected);
      if (behavior!=="adapter")assert.doesNotMatch(await turn.innerText(),/Interpreted as:/);
      assert.deepEqual(result.projections.slice(before),projection?[projection]:[]);
      assert.doesNotMatch(await turn.innerText(),/REMOTE TEXT/);
      result.cases.push(question);
    }
    async function expectLocalAbstention(question) {
      const before=network.length;
      await ask(question,/cannot support/,null);
      assert.equal(network.length,before,"Abstention made a network request: "+question);
    }
    const air={context:"none",cues:["air_moisture"]};
    const firstCall={context:"none",cues:["minutes_20","outreach"]};
    await ask("Who should I call in 20 minutes?",/20 minutes/,firstCall);
    assert.match(await page.locator(".desk-turn").last().innerText(),/API · Interpreted as:/);
    await page.getByRole("button",{name:"New conversation"}).click();
    await ask("Which partners merit outreach in twenty minutes?",/20 minutes/,{context:"none",cues:["minutes_20","outreach"]});
    await ask("Would ten fit instead?",/10 minutes/,{context:"calls",cues:["minutes_10"]});
    assert.match(await page.locator(".desk-turn").last().innerText(),/API · Interpreted as:/);
    await ask("What is the rationale behind that?",/10 minutes/,{context:"calls",cues:["reason"]});
    await expectLocalAbstention("Did twenty fit our available time?");
    await page.getByRole("button",{name:"New conversation"}).click();
    await expectLocalAbstention("Did we have outreach for twenty minutes?");
    await expectLocalAbstention("Did our partners have outreach for ten minutes?");
    await expectLocalAbstention("Did we have outreach for 20 minutes?");
    await expectLocalAbstention("What is the overall impact of every bottleneck batch on individual commitments?");
    await page.getByRole("button",{name:"New conversation"}).click();
    await ask("How damp was the air outside?",/77% RH/,air);
    assert.match(await page.locator(".desk-turn").last().innerText(),/Interpreted as: What is the humidity reading/);
    await ask("How damp is it for private-name@example.test?",/cannot support/,null);
    await ask("What is my order QX88921?",/cannot support/,null);
    await ask("Set aside the critical lot",/read-only/,null);
    await ask("How many are packable?",/cannot support/,null);
    const coverage="What is the overall impact of every bottleneck batch?";
    const identities="Which individual commitments show the impact of every bottleneck batch?";
    await ask(coverage,/need 14 units of PART001; at most 3 are eligible/,{context:"none",cues:["coverage_focus","impact","severe_hold"]});
    await ask("Who is responsible?",/do not establish who is responsible/,null);
    await ask(identities,/1 deferred \(U4\)/,{context:"rescue",cues:["impact","list_focus","severe_hold"]});
    assert.equal(rescueQueries.length,2);
    assert.equal(rescueQueries[0],rescueQueries[1]);
    behavior="wrong_hold";
    // The existing local interpreter can answer this independently of the model.
    // Reject the foreign selection and check that only the verified case was read.
    await ask(identities,/1 deferred \(U4\)/,{context:"rescue",cues:["impact","list_focus","severe_hold"]});
    assert.equal(rescueQueries.length,3);
    assert.equal(rescueQueries[2],rescueQueries[0],"Mismatched hold must never be fetched");
    assert.match(await page.locator(".desk-turn").last().innerText(),/Matched locally:/);
    for (behavior of ["down","foreign","text","null"]) {
      await page.getByRole("button",{name:"New conversation"}).click();
      await ask("Who should I call in 20 minutes?",/For 20 minutes/,firstCall);
      assert.match(await page.locator(".desk-turn").last().innerText(),/Local rules/);
      await page.getByRole("button",{name:"New conversation"}).click();
      await ask("How damp is it?",/77% RH/,air);
      assert.match(await page.locator(".desk-turn").last().innerText(),/Matched locally: What is the humidity reading/);
    }
    for (behavior of ["down","foreign","text","null"]) {
      await page.getByRole("button",{name:"New conversation"}).click();
      await ask("Which partners merit outreach in twenty minutes?",/For 20 minutes/, {context:"none",cues:["minutes_20","outreach"]});
      assert.match(await page.locator(".desk-turn").last().innerText(),/Matched locally to the supplier call plan/);
    }
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log(JSON.stringify(result,null,2));
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

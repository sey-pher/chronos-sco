// Isolated UI regression. Playwright fulfills every browser request from memory or local files.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.CHRONOS_PLAYWRIGHT || "playwright");
const root = path.join(__dirname, "..", "web");
const origin = "https://warehouse.invalid";
const base = origin + "/api/chronos-sco/v1/";
const supplierNames = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "call-windows.json"))).minutesBySupplier);
const suppliers = {asOf: "2026-12-11", location: "LOC-WARE-001", kpi: "SupplierTest", cube: "SupplierCube",
  completed: 60, onTime: 30, suppliers: supplierNames.map((name,i) => ({name,completed:10,onTime:5,overdue:i+1}))};
const lot = {source:"SCO native inventory",product:"PART004",location:"LOC-WARE-001",scenarioDate:"2026-12-11",
  excludeThrough:"2027-01-01",bufferDays:21,lot:{id:"test-lot",quantity:17,expiresAt:"2027-01-05T00:00:00Z",unit:"Each"}};
const dashboard = {metrics:{insideBuffer:2,population:5,percent:40,expired:0,eligible:3,noStock:0}, detail:{product:"PART004",expired:0,insideBuffer:0,eligible:3},scenarioDate:lot.scenarioDate, cutoff:lot.excludeThrough,location:lot.location,cube:"TestCube",kpi:"TestKPI"};
const mime = {".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json"};
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHRONOS_BRAVE,headless:true,chromiumSandbox:true,
    args:["--disable-background-networking"]});
  const result = {scope:"Brave with intercepted test fixtures; no SCO server",pages:[],questions:[],errors:[]};
  try {
    const ctx = await browser.newContext({serviceWorkers:"block", viewport:{width:1250,height:800}});
    const page = await ctx.newPage();
    page.on("pageerror", e=>result.errors.push(e.message));
    let unavailable=false, staleReceipt=false, corruptReceipt=false;
    const calls = [];
    await ctx.route("**/*",async route=>{
      const req=route.request(), url = req.url();
      assert.equal(req.method(),"GET");
      assert.ok(url.startsWith(base));
      const key=new URL(url).pathname.slice(new URL(base).pathname.length);
      calls.push(key);
      const send = body=>route.fulfill({json:body});
      if(key==="next-lot/PART004") return unavailable ? route.fulfill({status:503,body:"Unavailable"}) : send(lot);
      if(key==="supplier-performance") return send(suppliers);
      if(key==="dashboard-data") return send(dashboard);
      if(key==="humidity-status") return send({state:"awaiting-observation"});
      if(key==="rescue-preview") {
        const critical=new URL(url).searchParams.get("case")==="critical";
        const plan={policy:"date",ready:4,retained:critical?2:1,units_overallocated:0,added:["N2"],deferred:["U4"]};
        return send({name:critical?"One critical PART001 lot":"Every PART001 lot (stress test)",data_source:"sco-native-inventory",
          demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",plans:[plan],best_observed:critical?plan:null,
          order_map:{ids:["u","v","U4","N1","N2","N3","N4","N5","N6"],
            ready_by_policy:{date:["u",critical?"v":"N3","N1","N2"]}},
          protected_ids:["u","v"],order_count:9});
      }
      if(key==="resilience-preview" || key==="preparation-plan") return send({});
      if(key.startsWith("dispatch-receipt/")){
        const rule=key.split("/").pop();
        assert.ok(["strict","inclusive"].includes(rule));
        const raw=fs.readFileSync(path.join(root,"dispatch",rule+".json"));
        return route.fulfill({body:corruptReceipt?Buffer.concat([raw,Buffer.from(" ")]):raw,contentType:"application/json",
          headers:staleReceipt?{}:{"X-Chronos-Inventory":"matched-sco"}});
      }
      const filename = key==="dashboard"?"dashboard.html":key||"index.html";
      assert.ok(!filename.includes("/"));
      return route.fulfill({body:fs.readFileSync(path.join(root,filename)),contentType:mime[path.extname(filename)]});
    });
    for(const entry of ["", "resilience.html", "rescue.html", "dispatch.html","dashboard"]){
      await page.goto(base+entry);
      await page.locator("#desk-launch").click();
      assert.equal(await page.locator("#desk-question").evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#desk-panel").isHidden(),true);
      result.pages.push(entry||"lot lookup");
    }
    await page.locator("#desk-launch").click();
    async function ask(question,expected){
      const size=await page.locator(".desk-turn").count();
      await page.getByLabel("Your question").fill(question);
      await page.getByRole("button",{name:"Send",exact:true}).click();
      await page.waitForFunction(n=>document.querySelectorAll(".desk-turn").length===n+1&&document.querySelector('#desk-panel form')?.getAttribute('aria-busy')==='false',size);
      const turn=page.locator(".desk-turn").last();
      const answer=await turn.locator(".desk-reply").textContent();
      assert.match(answer,expected,question);
      result.questions.push(question);
      return turn;
    }
    let turn=await ask("Which PART004 lot ships first?",/17 units/);
    const link=turn.locator("a");
    const href=new URL(await link.getAttribute("href"), base);
    assert.deepEqual(Object.fromEntries(href.searchParams),{product:"PART004",location:"LOC-WARE-001",date:"2026-12-11"});
    assert.equal(await link.getAttribute("target"),"_blank");
    await ask("Who should I call in 20 minutes?",/20 minutes/);
    await ask("And in 10 minutes?",/10 minutes/);
    await ask("What is the humidity reading?",/first observation/i);
    await ask("Compare the strict dispatch receipt with RushProof",/133/);
    await ask("What about the inclusive rule?",/146/);
    staleReceipt=true;
    await ask("Compare the strict dispatch receipt with RushProof",/could not verify|unable to verify/i);
    staleReceipt=false;corruptReceipt=true;
    await ask("Compare the strict dispatch receipt with RushProof",/could not verify|unable to verify/i);
    await ask("What if we set aside the critical lot?",/4 of 9/);
    await ask("Which orders change under the severe shortage?",/1 deferred \(U4\)/);
    const before=calls.length;
    await ask("Set aside the critical lot",/read-only/i);
    await ask("Change the inventory for PART004",/cannot|can.t|unable|outside/i);
    await ask("What will the price of gold be tomorrow?",/cannot|can.t|unable|outside/i);
    await ask("Why?",/cannot|can.t|unable|outside/i);
    assert.equal(calls.length,before);
    unavailable=true;
    await ask("Which PART004 lot ships first?",/couldn.t verify/);
    for (const width of [1340, 360]) {
      await page.setViewportSize({width,height:width===360?640:800});
      const geometry=await page.locator(".desk-send").evaluate(send=>{
        const text=document.createRange();
        text.selectNodeContents(send);
        return {lines:text.getClientRects().length, input:document.querySelector("#desk-question").getBoundingClientRect().width, form:send.form.getBoundingClientRect().width, padding:getComputedStyle(send.form).padding, margin:getComputedStyle(document.querySelector("#desk-question")).margin, computed:getComputedStyle(document.querySelector("#desk-question")).width};
      });
      assert.equal(geometry.lines,1,"Send label wrapped at "+width);
      assert.ok(geometry.input>=geometry.form-4,"Question input did not span the form at "+width+": "+JSON.stringify(geometry));
      if (width===1340 && process.env.CHRONOS_DESK_DESKTOP)
        await page.locator("#desk-panel").screenshot({path:process.env.CHRONOS_DESK_DESKTOP});
    }
    const box=await page.locator("#desk-panel").boundingBox();
    assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=361 && box.y+box.height<=641);
    if(process.env.CHRONOS_DESK_CAPTURE) await page.locator("#desk-panel").screenshot({path:process.env.CHRONOS_DESK_CAPTURE});
    await page.getByRole("button",{name:"New conversation"}).click();
    assert.equal(await page.locator(".desk-turn").count(),0);
    await ctx.close();
    assert.deepEqual(result.errors,[]);
    console.log(JSON.stringify(result,null,2));
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});

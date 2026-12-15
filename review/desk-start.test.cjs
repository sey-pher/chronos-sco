"use strict";
// Offline load-order and lot-card regression. No browser, credentials or network.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const web=file=>fs.readFileSync(path.join(__dirname,"..","web",file),"utf8");
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function page(view,fetch) {
  const elements=new Map(),all=[];
  class Element extends EventTarget {
    constructor(){super(); all.push(this); this.value="";this.dataset={}; this.classList={toggle(){},add(){}};this.children=[];}
    querySelectorAll(){return []}
    append(...items){this.children.push(...items)}
    prepend(...items){this.children.unshift(...items)}
    replaceChildren(...items){this.children=items}
    requestSubmit(){this.dispatchEvent(new Event("submit",{cancelable:true}))}
    setAttribute(){} removeAttribute(){} focus(){}
  }
  const document=new EventTarget();
  document.getElementById=id=>{
    if(!elements.has(id))elements.set(id,new Element());
    return elements.get(id);
  };
  document.body=new Element();document.body.dataset.view=view;
  document.querySelector=selector=>document.getElementById(selector.replace(/^#/,""));
  document.querySelectorAll=()=>[];
  document.createElement=document.createElementNS=()=>new Element();
  document.createTextNode=text=>({textContent:text});
  class FormData extends URLSearchParams {constructor(form){super(form.fields)}}
  class CustomEvent extends Event {constructor(type,options){super(type);this.detail=options.detail}}
  const box=vm.createContext({document,fetch,AbortController,Event,CustomEvent,URL,URLSearchParams,FormData,
    window:{location:new URL("https://warehouse.invalid/"),history:{replaceState(){}}},matchMedia:()=>new Element()});
  const run=file=>vm.runInContext(web(file),box,{filename:file});
  return {run,window:box.window,document,get:document.getElementById,all};
}

test("A completed selection arrives before the chat script and a later reset clears it",async()=>{
  const plan={policy:"Urgent first, then arrival",ready:2,retained:1,units_overallocated:0,
    added:[],deferred:[],missing_urgent:[],shortages:[]};
  const preview={name:"One critical PART001 lot",data_source:"sco-native-inventory",
    demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",order_count:3,protected_ids:["a"],
    baseline_ready:2,plans:[plan],best_observed:plan,shortage_proof:[],held:[{units:4}]};
  const {run,window,get,all}=page("rescue",async()=>({ok:true,json:async()=>preview}));
  const field=get("case");
  field.options=field.selectedOptions=[{value:"critical",textContent:preview.name}];
  field.labels=[get("label")];field.parentElement=get("parent");
  window.location.search="?case=critical";
  run("desk-scope.js");run("rescue.js");await tick();
  assert.equal(get("after").textContent,"2 / 3");
  assert.equal(window.chronosRescueSelection.policy,plan.policy);
  run("call-desk.js");run("sco-assistant.js");run("desk-ui.js");
  const line=all.find(node=>node.id==="desk-context");
  assert.match(line.textContent,/One critical PART001 lot · Urgent first, then arrival/);
  field.value="severe";field.dispatchEvent(new Event("change"));
  assert.equal(window.chronosRescueSelection,null);
  assert.match(line.textContent,/No comparison selected/);
});

test("Lots binds the first eligible day to applied filters and rejects contradictory evidence",async()=>{
  let response;
  const {run,window,get}=page("index",async()=>({ok:true,json:async()=>response}));
  const form=get("lot-form");
  form.fields={product:"part004",location:"loc-ware-001",date:"2026-12-11"};
  const row={source:"SCO native inventory",product:"PART004",location:"LOC-WARE-001",scenarioDate:form.fields.date,
    excludeThrough:"2027-01-01",bufferDays:21,lot:{id:"lot-7",quantity:21,unit:"Each",expiresAt:"2027-01-02T00:00:00+00:00"}};
  const scripts=[...web("index.html").matchAll(/<script [^>]*src="[^"]+\/([^/"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(scripts.slice(0,2),["desk-scope.js","sco.js"]);
  scripts.slice(0,2).forEach(run);
  async function lookup(value){response=value;form.requestSubmit();await tick();assert.equal(get("lookup").disabled,false)}
  await lookup(row);
  assert.equal(get("quantity").textContent,"21 units");
  assert.equal(window.chronosLotSelection.product,"PART004");
  form.dispatchEvent(new Event("input"));
  assert.equal(window.chronosLotSelection,null);
  assert.equal(get("observation").hidden,true);
  for(const patch of [{product:"PART001"},{location:"OTHER"},{scenarioDate:"2026-12-10",excludeThrough:"2026-12-31"},
    {source:"unrelated"},{bufferDays:20},{excludeThrough:"2027-01-02",lot:null},
    ...[{quantity:0},{quantity:1.5},{unit:"Box"},{id:""},{expiresAt:"2027-01-01T23:59:59Z"},
      {expiresAt:"2027-02-30T12:00:00Z"}].map(delta=>({lot:{...row.lot,...delta}}))]){
    await lookup({...row,...patch});
    assert.equal(get("observation").hidden,true,JSON.stringify(patch));
    assert.equal(get("quantity").textContent,"");
    assert.equal(window.chronosLotSelection,null);
    assert.match(get("status").textContent,/inconsistent|did not match/);
  }
  await lookup({...row,lot:null});
  assert.match(get("status").textContent,/No eligible lot/);
  assert.equal(get("result-lot").hidden,true);
  assert.equal(window.chronosLotSelection.date,form.fields.date);
});

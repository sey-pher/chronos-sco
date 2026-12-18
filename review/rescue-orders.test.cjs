"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const policy={ready:8,retained:2,units_overallocated:0,policy:"Date",added:["new"],deferred:["x","y"],
  shortages:[{order:"y",items:{PART002:7}},{order:"x",items:{PART003:3}}]};
const other={...policy,policy:"Stable",ready:8,added:[],deferred:["z"]};
const rescue={name:"One critical PART001 lot",data_source:"sco-native-inventory",
  demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",order_count:11,protected_ids:["a","b"],
  plans:[other,policy],best_observed:{policy:"Date"},least_disruptive_observed:{policy:"Stable"},
  order_labels:Object.fromEntries(["x","y","z","new"].map((id,i)=>[id,{customer:"Shop "+id,date:"2026-03-1"+i}]))};
const ask=(q,prior,record=rescue)=>answer(interpret(q,prior),{rescue:record});
const prior=interpret("What if the critical lot is held?");
test("deferred follows the evidence, not the supplied number, names or row positions",()=>{
 for(const q of ["Which orders are deferred in the critical scenario?",
  "Name the five orders deferred by the recommended plan.",
  "Please list all the postponed orders.", "In the critical PART001 lot scenario, which orders get deferred?",
  "Which orders would the best plan defer?", "Show me the orders deferred by the recommended option.",
  "Which orders are deferred in the critical scenario by the recommended plan?",
  "Can you identify the deferred customer orders?"]){
   const reply=ask(q,prior);
   assert.equal(reply.status,"answered",q);
   assert.match(reply.text,/2 deferred\n.*Shop x.*3 × PART003 · x\n.*Shop y.*7 × PART002 · y/);
   assert.doesNotMatch(reply.text,/Shop new|Shop z|five|5 deferred/);
 }
});
test("affected includes both directions, including original read-only change grammar",()=>{
 for(const q of ["Which orders are affected in the critical PART001 lot scenario?",
   "Which orders would change in the critical scenario?", "Which orders will change under the severe shortage?",
   "And which orders change?", "Tell me the names of the affected orders.", "Which orders does the recommended plan affect?"]){
   const intent=interpret(q,prior);
   assert.equal(intent.changedOrders,true,q);
   if(q.includes("severe"))assert.equal(intent.rescueCase,"severe");
   else assert.match(answer(intent,{rescue}).text,/2 deferred.*Shop x.*Shop y.*1 newly ready.*Shop new/s);
 }
});
test("missing scope, invalid policy and stale or untrusted evidence do not invent a plan",()=>{
 for(const p of [null,{}, {topic:"rescue",rescueCase:"unknown"}, interpret("Which PART004 lot ships first?",prior)]){
  assert.match(ask("List the deferred orders.",p).text,/Which shortage scenario/);
 }
 assert.match(ask("Name the orders affected by the selected plan.",prior).text,/Select a plan/);
 assert.equal(ask("List the deferred orders.",{...prior,policy:"gone"}).status,"unavailable");
 for(const bad of [{name:"Wrong"}, {demand_commit:"other"}, {data_source:"other"}, {plans:[{...policy,units_overallocated:1}]}]){
   assert.equal(ask("Which orders are deferred?",prior,{...rescue,...bad}).status,"unavailable");
 }
});
test("recommended, selected and least-disruptive never silently exchange labels",()=>{
 const selected={...prior,policy:"Stable"};
 assert.match(ask("Which orders are deferred?",selected).text,/Shop z/);
 assert.match(ask("Which orders are deferred by the recommended plan?",selected).text,/Shop x/);
 const stable=ask("What's the least disruptive alternative?",prior);
 assert.match(ask("List the affected orders.",stable.context).text,/Shop z/);
 assert.match(ask("Which orders are deferred by the best option?",stable.context).text,/Shop x/);
});
test("mutation, compound requests and responsibility are not list queries",()=>{
 for(const q of ["Cancel the deferred orders in the critical scenario.", "Defer the critical orders.",
   "Defer them in the critical scenario.", "Change the orders in the critical scenario.",
   "Which orders are deferred in the critical scenario? Now change stock.", "List deferred orders and delete them.",
   "Who caused the critical shortage?", "Set PART004 to 94.", "Which orders are affected by the critical PART004 lot?"]){
    assert.equal(ask(q,prior).status,"unsupported",q);
 }
});

test("orders for one customer on the same date retain distinct identifiers",()=>{
 const shared={customer:"Same shop",date:"2026-03-19"};
 const reply=ask("List the deferred orders.",prior,{...rescue,order_labels:{x:shared,y:shared}});
 assert.match(reply.text,/Same shop .* · x\n.*Same shop .* · y/);
});

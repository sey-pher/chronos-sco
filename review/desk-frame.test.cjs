"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const frame=require("../web/desk-scope.js");
const stamp="2026-03-19", location="TEST-WH";
const dashboard={scenarioDate:stamp,location,kpi:"Test",cutoff:"2026-04-09",
  metrics:{eligible:34,expired:7,insideBuffer:9,population:43},
  detail:{product:"PART031",eligible:2,expired:1,insideBuffer:6}};
const date="Urgent first, then requested date",arrival="Urgent first, then arrival";
function preview(key) {
  const policies={[date]:["a","b"],[arrival]:["a","c","d"]};
  return {name:frame.names[key],data_source:"sco-native-inventory",demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
    order_count:4,protected_ids:["a"],order_map:{ids:["a","b","c","d"],ready_by_policy:policies},
    plans:Object.entries(policies).map(([policy,ids])=>({policy,ready:ids.length,retained:1,units_overallocated:0,
      missing_urgent:[],added:[],deferred:["a","b","c","d"].filter(id=>!ids.includes(id))})),
    best_observed:{policy:arrival}};
}
test("a comparison is derived from identities; policy, metric and view have separate lifetimes",()=>{
  const rescue=preview("critical"),view={topic:"rescue",rescueCase:"critical",policy:date};
  let ctx;
  const ask=q=>{const result=answer(interpret(q,ctx,view),{rescue,dashboard});ctx=result.context;return result.text};
  assert.match(ask("How many orders are ready in my marked plan?"),/2\/4 ready/);
  assert.match(ask("What if I picked the recommended plan?"),/3\/4 ready/);
  assert.match(ask("How many of them are still ready in the selected option?"),/1 of those 3/);
  assert.equal(ctx.policy,date);
  assert.match(ask("Compare deferred orders for arrival versus requested date."),/1 more deferred/);
  assert.match(ask("Which orders are ready on screen?"),/2\/4 ready/);
  assert.equal(ctx.policy,date);
  assert.ok(["selectedPolicy","other","reference","supplier","comparator","budget","product","previousPolicy"].every(k=>!(k in ctx)));
});
test("two sources must share a study population, even if the totals match",()=>{
  const view={topic:"rescue",rescueCase:"critical",policy:date};
  const intent=interpret("How many more urgent orders are protected with a substitute than in the current case?",null,view);
  const rescue=preview("no-impact"),reference=preview("critical");
  assert.match(answer(intent,{rescue,reference,dashboard}).text,/Difference: 0/);
  reference.order_map.ids[3]="unrelated";
  reference.order_map.ready_by_policy[arrival][2]="unrelated";
  assert.equal(answer(intent,{rescue,reference,dashboard}).status,"unavailable");
  assert.equal(frame.compatible(rescue,"critical"),false);
  rescue.plans[0].units_overallocated=1;
  assert.equal(frame.compatible(rescue,"no-impact"),false);
});
test("SKU breakdown and dates never fall back to another warehouse or a global population",()=>{
  const view={topic:"lot",product:"part031",location,date:stamp};
  for(const date of ["3 March 2028","September 8, 2029","03/03/2028","2029-09-08","12th of June"])
    assert.equal(interpret("Which lot is eligible on "+date+"?",null,view).reason,"date-scope");
  const count=v=>answer(interpret("How many lots are eligible for this product?",null,v),{dashboard}).text;
  assert.match(count(view),/2 eligible lots/);
  for(const field of [{product:"PART032"},{location:"ELSEWHERE"},{date:"2026-03-20"}])
    assert.match(count({...view,...field}),/no verified breakdown/);
});
test("switch between a simulated group, a confirmed budget and all suppliers",()=>{
  const view={callMinutes:30};
  const first=interpret("Who should I call with seven fewer minutes than the selected call budget?",null,view);
  assert.equal(first.budget,23);
  const previous=frame.remember(first);
  assert.equal(interpret("What overdue orders does that group represent?",previous,view).budget,23);
  assert.equal(interpret("How many overdue orders are in my selected group?",previous,view).budget,30);
  assert.equal(interpret("How many overdue orders across suppliers?",previous,view).topic,"suppliers");
  assert.equal(interpret("How many overdue orders does that group cover?",null,view).reason,"budget-scope");
});
test("reject actions, distinguish unsupported measurements and stop cross-topic carryover",()=>{
  for(const q of ["Please schedule the calls.","Cancel orders now.","Execute the selected plan."])
    assert.equal(interpret(q).topic,"unsupported");
  assert.equal(interpret("Will humidity rise tonight?").reason,"forecast");
  assert.equal(interpret("How many real shipments were dispatched?").reason,"history");
  assert.deepEqual(frame.remember({topic:"humidity",budget:40,policy:date,rule:"inclusive"}),{topic:"humidity"});
});

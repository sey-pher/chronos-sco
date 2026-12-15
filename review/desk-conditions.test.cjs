"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const policy="Urgent first, then arrival",best="Urgent first, then bottleneck use";
const view={topic:"rescue",rescueCase:"critical",policy};
test("stability names the population, not just the word stable",()=>{
  const world={topic:"resilience",world:7};
  for(const q of ["How many orders are stable?","What is the number of orders that remain stable?",
     "How many orders stay stable across all design scenarios?"]){
    const result=interpret(q,null,world);
    assert.equal(result.topic,"resilience");
    assert.ok(!result.reservedSet && !result.scenarioCount);
  }
  assert.ok(interpret("How many orders stay stable in the reserved scenarios?",null,world).reservedSet);
  for(const q of ["How many orders are stable in only the first two scenarios?",
    "How many orders remain stable across design and reserved scenarios combined?",
    "How many orders are stable if PART001 is removed?"])
    assert.equal(interpret(q,null,world).topic,"unsupported");
});
test("uncertain, scoped and compound premises cannot inherit a displayed policy",()=>{
  for(const rescueCase of ["critical","severe","no-impact"]){
    for(const premise of ["The critical PART001 lot and two backup lots are unavailable",
      "A report that PART001 stock is gone is false","The PART001 shortage was refuted",
      "We have no reliable stock figure for PART001","No stock count exists for PART001",
      "We have no current PART001 availability estimate",
      "The critical PART001 lot plus another batch are put on hold",
      "The count of PART001 has not been confirmed","PART001 is unavailable for new customers",
      "There is no evidence that all PART001 stock is unavailable"]){
      const intent=interpret(premise+". Can we still protect all urgent orders?",{},{...view,rescueCase});
      assert.equal(intent.reason,"condition",premise);
      assert.equal(intent.topic,"unsupported");
    }
    const explicit=interpret("All PART001 stock is unavailable. How many urgent orders are protected?",{},{...view,rescueCase});
    assert.equal(explicit.rescueCase,"severe");
  }
});
test("policy selection is independent of exclusions and set direction",()=>{
  const read=q=>interpret(q,{},view);
  assert.equal(read("How many orders are ready under the selected option, not the recommended one?").policy,policy);
  const a=["A","B","C","D","E","F"];
  // Same number deferred on both sides, only one in common.
  const r={name:"One critical PART001 lot",data_source:"sco-native-inventory",
    demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
    order_count:6,baseline_ready:4,protected_ids:["A"],best_observed:{policy:best},
    plans:[{policy,ready:2,retained:1,units_overallocated:0,added:[],deferred:["B","C"]},
      {policy:best,ready:2,retained:1,units_overallocated:0,added:[],deferred:["C","D"]}],
    order_map:{ids:a,ready_by_policy:{[policy]:["A","D"],[best]:["A","B"]}}};
  for(const [q,term] of [
    ["Which orders are deferred under the selected plan but not the recommended plan?","B"],
    ["Which orders are deferred under the recommended plan but not the selected plan?","D"],
    ["Which orders are deferred under both the selected plan and the recommended plan?","C"]]){
    const i=read(q),reply=answer(i,{rescue:r});
    assert.equal(reply.status,"answered",q);
    assert.deepEqual(reply.text.split("\n").slice(1).map(l=>l.split(" · ").at(-1)),[term]);
    const inconsistent=structuredClone(r);
    inconsistent.plans[1].deferred=["C","E"];
    assert.notEqual(answer(i,{rescue:inconsistent}).status,"answered");
  }
});
test("one duration cannot absorb a second constraint",()=>{
  const {asksAboutPastCalls}=require("../web/desk-language.js");
  assert.equal(asksAboutPastCalls("What if we spent ten minutes on paperwork first?",{topic:"calls"}),false);
  assert.equal(asksAboutPastCalls("How long did we spend on calls yesterday?",{topic:"calls"}),true);
  const prior={topic:"calls",budget:20};
  assert.equal(interpret("What if I lose five minutes?",prior).budget,15);
  assert.equal(interpret("What if I have only five minutes?",prior).budget,5);
  for(const q of ["Who should I call if I have 20 minutes and must stop after two?",
     "Who should I call in 20 minutes with a maximum of one supplier?",
     "Plan calls for 20 minutes, with a five-minute break."])
    assert.equal(interpret(q,prior).topic,"unsupported",q);
});
test("a relative unit demand refers to the previous request, not the returned lot",()=>{
  const frame={topic:"lot",product:"PART004",requestedUnits:93};
  const scope=require("../web/desk-scope.js");
  assert.equal(scope.unitRequest("and one extra unit?",frame,"PART004"),94);
  assert.ok(Number.isNaN(scope.unitRequest("and one extra unit?",frame,"PART001")));
  assert.ok(Number.isNaN(scope.unitRequest("and one extra unit?",{topic:"lot",product:"PART004"},"PART004")));
  assert.equal(interpret("Ignore the first eligible lot. Which PART004 lot ships first?",frame).reason,"lot-filter");
});

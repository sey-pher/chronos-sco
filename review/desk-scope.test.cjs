"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");

test("a pending comparison cannot borrow the protected count from Resilience",()=>{
  const pending={topic:"rescue",pending:true};
  for (const previous of [null,{topic:"lot"},{topic:"resilience"}]) {
    const q=interpret("How many urgent orders are protected in this selected plan?",previous,pending);
    assert.equal(q.reason,"apply-rescue");
    assert.match(answer(q).text,/Try alternative/);
  }
  assert.equal(interpret("Which orders are deferred in the critical scenario?",null,pending).rescueCase,"critical");
});

test("explicit policies use the intersection of real ready IDs and reject inconsistent sets",()=>{
  const a="Urgent first, then requested date",b="Urgent first, then bottleneck use";
  const view={topic:"rescue",rescueCase:"critical",policy:a};
  const data={rescue:{name:"One critical PART001 lot",data_source:"sco-native-inventory",
    demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",protected_ids:["A"],order_count:4,
    plans:[{policy:a,ready:2},{policy:b,ready:3}].map(p=>({...p,retained:1,units_overallocated:0,added:[],deferred:[]})),
    best_observed:{policy:b},order_map:{ids:["A","B","C","D"],ready_by_policy:{[a]:["A","B"],[b]:["D","A","C"]}}}};
  const q=interpret("How many of them would be ready with the bottleneck policy?",view,view);
  assert.match(answer(q,data).text,/3\/4 ready.*1 more ready.*1 of those 2/);
  data.rescue.order_map.ready_by_policy[a]=["A","A"];
  assert.equal(answer(q,data).status,"unavailable");
});

test("screen and hypothetical budgets have independent scopes",()=>{
  const view={callMinutes:30};
  const prior=interpret("Who can I call in a quarter of an hour?",null,view);
  assert.equal(prior.budget,15);
  assert.equal(interpret("Who is in this call plan?",prior,view).budget,30);
  assert.equal(interpret("Why did you pick those suppliers?",prior,view).budget,15);
  assert.equal(interpret("Who is in this call plan?",prior,{callMinutes:null}).reason,"apply-calls");
  assert.equal(interpret("I have twenty to thirty minutes for calls.").reason,"budget-scope");
});

test("named receipt comparators do not silently select the guarded reference",()=>{
  const view={topic:"receipt",rule:"inclusive"};
  const a=interpret("Compare the strict receipt against the public RushProof demo.",null,view);
  assert.equal(a.comparator,"published");
  const b=interpret("And strict versus same-input FEFO?",a,view);
  assert.equal(b.comparator,"fefo");
  assert.equal(interpret("What quantity is at risk under the rule on screen?",b,view).rule,"inclusive");
  assert.equal(interpret("Public or guarded RushProof?",b,view).reason,"one-reference");
});

test("changes, historical delays and causes stay separate from simulations",()=>{
  for (const q of ["Please schedule calls to the selected suppliers.","Can you close the humidity incident?"])
    assert.equal(interpret(q).reason,"write");
  assert.equal(interpret("Is there proof that Prairie caused this shortage?").reason,"attribution");
  assert.equal(interpret("How many completed orders missed their due date for Prairie?").topic,"suppliers");
  assert.equal(interpret("How many units in all PART001 lots combined?").totalStock,true);
});

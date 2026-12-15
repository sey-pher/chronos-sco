"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const Scope=require("../web/desk-scope.js");
const plan={topic:"rescue",rescueCase:"critical",policy:"Urgent first, then arrival"};
const screen={topic:"lot",product:"PART004",location:"LOC-WARE-001",date:"2026-12-11",expires:"2027-01-04"};
test("a named reference does not replace the subject of a comparison",()=>{
  const first=interpret("How many orders are ready with the bottleneck policy?",null,plan);
  const second=interpret("How many orders did we gain over the arrival policy?",Scope.remember(first),plan);
  assert.equal(second.policy,"Urgent first, then bottleneck use");
  assert.equal(second.previousPolicy,plan.policy);
  const third=interpret("How many of those 56 orders remain ready with bottleneck?",Scope.remember(second,second.policy),plan);
  assert.equal(third.previousPolicy,plan.policy);
  assert.equal(interpret("How many orders did we gain over arrival?",null,plan).reason,"comparison-scope");
});
test("the full set is not evidence for a subset or a joint intersection",()=>{
  const view={topic:"resilience",world:10};
  for(const q of ["How many are ready in just the first two reserved scenarios?",
    "How many orders remain ready across reserved cases 1 and 2 only?",
    "How many stay ready across all design and reserved scenarios combined?",
    "How many are ready in all reserved scenarios except scenario 3?"])
    assert.equal(interpret(q,null,view).reason,"subset",q);
  assert(interpret("How many orders stay ready across all three reserved cases?",null,view).reservedSet);
  assert.equal(interpret("How many urgent orders are protected with a replacement?",null,
    {...plan,rescueCase:"severe"}).rescueCase,"no-impact");
});
test("bind a complete loss independently of the visible or last comparison",()=>{
  for(const rescueCase of Object.keys(Scope.names)){
    for(const q of ["How many urgent orders stay ready if every last PART001 batch is held?",
      "How many orders can we prepare with no usable PART001 inventory?",
      "With all the PART001 stock frozen, how many urgent orders are protected?"]){
      const intent=interpret(q,plan,{...plan,rescueCase});
      assert.equal(intent.topic,"rescue",q);
      assert.equal(intent.rescueCase,"severe",q);
    }
    assert.equal(interpret("How many urgent orders are protected in my selected plan?",null,{...plan,rescueCase}).rescueCase,rescueCase);
  }
});
test("an unresolved change cannot borrow readiness from a selected plan",()=>{
  for(const q of ["If only half of PART001 is blocked, are we safe?",
    "Can we protect urgent orders if not all PART001 lots are held?",
    "If all PART001 stock is no longer held, are these orders ready?",
    "How many urgent orders stay ready if all but one PART001 lot is lost?",
    "If only 3 units of PART001 are lost, is the plan safe?",
    "Can the plan protect every urgent order if the warehouse closes?"]){
    const intent=interpret(q,plan,plan);
    assert.equal(intent.reason,"condition",q);
    assert.equal(answer(intent,{}).status,"unsupported");
  }
});
test("ID membership is checked, not just totals",()=>{
  const rescue={name:Scope.names.critical,data_source:"sco-native-inventory",demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
    protected_ids:["A","B"],order_count:3,plans:[{policy:"a",ready:2,retained:1,units_overallocated:0,missing_urgent:["B"]}],
    order_map:{ids:["A","B","C"],ready_by_policy:{a:["A","C"]}}};
  assert(Scope.compatible(rescue,"critical"));
  rescue.order_map.ready_by_policy.a=["B","C"];
  assert(!Scope.compatible(rescue,"critical"));
  rescue.order_map.ready_by_policy.a=["A","A"];
  assert(!Scope.compatible(rescue,"critical"));
});
test("date projections check the displayed expiry only, with an inclusive cutoff",()=>{
  for(const [days,cutoff,policy] of [["two","2027-01-03","still clear"],["three","2027-01-04","fail"],["42","2027-02-12","fail"]]){
    const q="What is the first lot for PART004 in "+days+" days?";
    const i=interpret(q,null,screen);
    assert.equal(i.projection.through,cutoff);
    const a=answer(i,{});
    assert(a.text.includes(policy));
    assert(!a.text.includes("select lot"));
    assert.equal(interpret(q,null,{...screen,product:"PART001"}).projection,undefined);
  }
  assert.equal(interpret("How many lots are inside the 21 day warning window?").topic,"dashboard");
});
test("a single lot quantity and an order scenario are different questions",()=>{
  const view={...screen,product:"PART001"};
  const i=interpret("Can the first lot cover 11 units of PART001 without splitting the order?",null,view);
  assert.equal(i.topic,"lot");assert.equal(i.requestedUnits,11);
  const c=Scope.remember(i);assert(Object.isFrozen(c));
  assert.equal(interpret("What if we need only 8 instead?",c,view).requestedUnits,8);
  assert.equal(interpret("What if we cut that to 9 units?",c,view).requestedUnits,9);
  assert.equal(interpret("What if we need 94 units from it?",null,screen).requestedUnits,94);
  assert.equal(interpret("What if we need 120 units of PART004 today?",null,screen).reason,"scope-date");
});
test("a bottleneck batch describes material, not the policy of the same name",()=>{
  const i=interpret("What is the overall impact of every bottleneck batch?",null,plan);
  assert.equal(i.rescueCase,"severe");
  assert(!i.metric && !i.policy);
  assert.equal(interpret("How many are deferred under bottleneck?",null,plan).policy,"Urgent first, then bottleneck use");
});
test("historical supplier, hypothetical calls and restricted supplier lists stay separate",()=>{
  const c=interpret("Who should I call with fifteen minutes?");
  assert.equal(c.budget,15);
  assert.equal(interpret("How many more overdue orders could I cover by adding 5 minutes?",c).budget,20);
  assert.equal(interpret("Who should I call in 20 minutes without Cocoa?",c).reason,"call-constraint");
  assert.equal(interpret("Was that purchase order delivered on time?",{topic:"order",supplier:"prairie"}).topic,"order");
});
test("percent decimal separators, threshold and two hypothetical readings",()=>{
  assert.deepEqual(Scope.humidity("80,50%"),[80.5]);
  assert.deepEqual(Scope.humidity("80.50 percent"),[80.5]);
  assert.deepEqual(Scope.humidity("from 79.9% to 80%"),[79.9,80]);
  for(const q of ["-1%","102%","1.2.3%","humidity falls by 5%"])assert.equal(Scope.humidity(q),null);
});
test("receipt memory without confusing discussion and real shipments",()=>{
  const i=interpret("How many orders does the inclusive reservation-only plan complete?");
  const j=interpret("Which receipt alternative did we just discuss?",Scope.remember(i));
  assert.equal(j.rule,"inclusive");assert(j.receiptAlt);assert(!j.actualDispatch);
  assert.equal(interpret("Which orders were shipped?",j).topic,"unsupported");
});

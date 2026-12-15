"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const policy="Urgent first, then arrival",best="Urgent first, then bottleneck use";
const view={topic:"rescue",rescueCase:"critical",policy};
const read=q=>interpret(q,{},view);
function stock(){
  // Small synthetic case with a substitution even though the total fell.
  return {name:"One critical PART001 lot",data_source:"sco-native-inventory",
    demand_commit:"90f15b90705043aab2cd79092db925acc3604a62",
    order_count:5,baseline_ready:3,protected_ids:["a"],
    plans:[{policy,ready:2,retained:1,units_overallocated:0,added:["d"],deferred:["b","c"]},
      {policy:best,ready:3,retained:1,units_overallocated:0,added:["d"],deferred:["c"]}],
    best_observed:{policy:best},order_map:{ids:["a","b","c","d","e"],
      ready_by_policy:{[policy]:["a","d"],[best]:["a","b","d"]}}};
}
test("a local observation never proves total loss in any displayed scenario",()=>{
  for(const rescueCase of ["severe","critical","no-impact"]){
    for(const place of ["at the store","in our shop","inside zone A","at a new hub","in one facility"]){
      const intent=interpret("Can we protect all urgent orders if 0 units of PART001 are available "+place+"?",{},{...view,rescueCase});
      assert.equal(intent.reason,"condition",place);
    }
    const global=interpret("Can we protect all urgent orders if 0 units of PART001 are available across all lots?",{},{...view,rescueCase});
    assert.equal(global.rescueCase,"severe");
  }
});
test("baseline is a set transition, not just a net difference",()=>{
  const question=read("What changed compared with before the lot was set aside?");
  const r=stock();
  const reply=answer(question,{rescue:r});
  assert.match(reply.text,/3\/5.*2\/5.*1 fewer ready.*2 deferred, 1 newly ready/);
  const rec=answer(read("How many orders were ready before the lot was held, and how many under the recommended plan?"),{rescue:r});
  assert.match(rec.text,/3\/5.*3\/5.*no net change.*1 deferred, 1 newly ready/);
  for(const modify of [r=>r.plans[1].deferred=["e"],r=>r.baseline_ready=2,r=>r.plans[0].added=["a","a"],r=>delete r.order_map]){
    const broken=stock();modify(broken);
    assert.notEqual(answer(question,{rescue:broken}).status,"answered");
  }
});
test("loss of readiness, all not ready and actual shipments are separate",()=>{
  const current=read("Which orders would slip under the current plan?");
  assert.equal(current.policy,policy);
  assert.equal(current.orderList,"deferred");
  const reply=answer(current,{rescue:stock()});
  assert.match(reply.text,/2 deferred/);assert.doesNotMatch(reply.text,/3 deferred|newly ready/);
  assert.equal(read("How many orders might fall behind?").metric,"deferred");
  assert.equal(read("Which orders actually shipped late under the current plan?").reason,"history");
  assert.equal(interpret("Which orders would slip under the current plan?").topic,"unsupported");
});
test("only complete read requests qualify, not a trailing action",()=>{
  for(const q of ["Put the lot on hold and tell me what changed compared with before.",
    "Set aside the lot and show the difference.","Which orders would slip? Cancel the orders.",
    "What changed after the lot was set aside? Set PART001 stock to 20.","Postpone the orders that would slip."]){
      assert.equal(read(q).topic,"unsupported",q);
  }
});

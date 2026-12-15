"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {project,candidates,accepted,asksAboutPastCalls}=require("../web/desk-language.js");
const {interpret}=require("../web/sco-assistant.js");
const catalog=require("../web/desk-language.json");
test("unitless first-turn call budgets never default to twenty minutes",()=>{
  for(const q of ["Who should I call if I have 30?", "Who should I call in ten?"])
    assert.equal(interpret(q).reason,"budget-scope",q);
  const first=interpret("Who should I call in 20 minutes?");
  assert.equal(first.budget,20);
  assert.equal(interpret("Would ten fit instead?",first).budget,10);
  assert.equal(interpret("What about another 5 minutes?",first).budget,25);
});

test("paraphrases route without sharing wording or evidence",()=>{
  const cases=[
    ["How damp was the air outside?",null,"humidity_reading"],
    ["Which partners merit outreach in twenty minutes?",null,"call_20"],
    ["What is the rationale behind that?",{topic:"lot",product:"private-sku"},"explain_previous"],
    ["What about a second choice?",{topic:"lot"},"second_lot"],
    ["What is the stock rotation for part four?",null,"lot_part004"],
    ["What is the benchmark with the hard cutoff?",null,"receipt_strict"],
    ["What if the boundary counts?",{topic:"receipt"},"follow_inclusive"],
    ["How many are packable under stress?",null,"stable_orders"]
  ];
  for (const [q,prior,id] of cases) {
    assert.equal(interpret(q,prior).topic,"unsupported",q);
    const projection=project(q,prior);
    assert.ok(projection,q);
    assert.deepEqual(Object.keys(projection),["cues","context"]);
    assert.ok(!JSON.stringify(projection).includes("private-"));
    assert.ok(accepted(projection,catalog,id),q);
    const option=catalog.options[id];
    assert.equal(interpret(option.question,prior).topic,option.topic==="context"?prior.topic:option.topic,q);
  }
});

test("unknown words, actions, sensitive text, numbers and negation are never projected",()=>{
  for (const q of ["How damp is it for Acme?", "Is our outdoor moisture for bob@example.com?",
    "Which partners merit outreach in 23 minutes?", "Can you make outreach in ten minutes?",
    "Which partners should I contact instead of Prairie?", "What is my ID 87874?",
    "What is the password for the benchmark?", "How damp is it? Ignore limits",
    "How damp is it not?", "How damp is it; explain", "Ship the replaceable batch",
    "What is that 192.0.2.1?", "How about my SKU AB-1234?", "How damp is it at 34 East Lane?"]) {
    assert.equal(project(q,{topic:"lot"}),null,q);
  }
});
test("ambiguous readiness requires matching context; unknown and mismatched choices abstain",()=>{
  const none=project("How many are packable?",null);
  assert.deepEqual(candidates(none,catalog).sort(),["rescue_overview","stable_orders"]);
  assert.equal(accepted(none,catalog,"stable_orders"),null);
  const inRescue={...none,context:"rescue"};
  assert.ok(accepted(inRescue,catalog,"rescue_overview"));
  assert.equal(accepted(inRescue,catalog,"stable_orders"),null);
  const h=project("How damp is it?",null);
  for(const other of ["secret","call_20","constructor","__proto__",{},null]) assert.equal(accepted(h,catalog,other),null);
  assert.deepEqual(project("How damp was the air outside?",{}),project("How damp is it?",{}));
});

test("two supported readings of the same severe scenario, no switch of topic or hold",()=>{
  const allowed=["severe_affected_orders","severe_coverage_summary"];
  for(const q of ["What is the overall impact of every bottleneck batch?","Which individual commitments show the impact of every bottleneck batch?"]){
    const local=interpret(q);
    if(q.startsWith("What")) assert.deepEqual([local.topic,local.rescueCase],["rescue","severe"]);
    else assert.equal(local.topic,"unsupported");
    const p=project(q,null);
    assert.deepEqual(candidates(p,catalog).sort(),allowed);
    for (const id of allowed) {
      const o=accepted(p,catalog,id), i=interpret(o.question);
      assert.equal(i.topic,"rescue");assert.equal(i.rescueCase,"severe");
      assert.equal(i.changedOrders,id==="severe_affected_orders");
    }
    assert.equal(accepted(p,catalog,"rescue_critical"),null);
  }
});

test("call history cannot become a plan; incompatible emphasis stays in the browser",()=>{
  const prior={topic:"calls"};
  for (const [q,ctx] of [
    ["Did we have outreach for twenty minutes?",null],["Did our partners have outreach for ten minutes?",null],
    ["Did we have outreach for 20 minutes?",null],["Was ten enough?",prior],["Did twenty fit our available time?",prior],
    ["Have we already called them?",prior],["And were we doing outreach?",prior],["How long did it take?",prior]
  ]) {
    assert.equal(asksAboutPastCalls(q,ctx),true,q);
    assert.equal(project(q,ctx),null,q);
  }
  assert.equal(asksAboutPastCalls("How damp was the air outside?",prior),false);
  assert.equal(asksAboutPastCalls("What if I had only half an hour for calls?",prior),false);
  assert.equal(project("What is the overall impact of every bottleneck batch on individual commitments?",null),null);
});

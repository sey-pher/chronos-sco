"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
const Scope=require("../web/desk-scope.js");
const {localReading}=require("../web/desk-language.js");
const catalog=require("../web/desk-language.json");
const view={topic:"rescue",rescueCase:"critical",policy:"Urgent first, then arrival"};
test("the stock quantifier belongs to the held goods",()=>{
  for(const rescueCase of Object.keys(Scope.names)){
    for(const [condition,expected] of [
      ["all bottleneck batches withheld","severe"],["every PART001 batch blocked","severe"],
      ["one critical PART001 lot on hold","critical"],["a single replaceable lot held","no-impact"]]){
      const intent=interpret("With "+condition+", which orders are affected?",null,{...view,rescueCase});
      assert.equal(intent.rescueCase,expected,condition);
      assert.equal(intent.changedOrders,true);
    }
    for(const condition of ["all but one PART001 lot withheld","all PART004 lots blocked",
       "all PART001 lots partly held","every PART001 batch isn't on hold",
       "all bottleneck batches held at one store","not all bottleneck batches withheld"]){
      assert.equal(interpret("With "+condition+", which orders are affected?",null,{...view,rescueCase}).topic,"unsupported",condition);
    }
  }
});
test("an attribution follow-up is bound to the condition, never a default on screen",()=>{
  for(const [scope,topic] of [["all","rescue"],["not all","unsupported"]]){
    const first=answer(interpret("Who is responsible if "+scope+" bottleneck batches are withheld?",null,view),{});
    assert.equal(first.status,"unsupported");
    const next=interpret("And what is the impact?",first.context,view);
    assert.equal(next.topic,topic);
    if(scope==="all"){
      assert.equal(next.rescueCase,"severe");
      assert.equal(next.verifyBottleneck,true);
      assert.equal(answer(next,{}).status,"unsupported");
    }
  }
});
test("spoken part IDs require exactly three digits and an explicit prefix",()=>{
  assert.equal(Scope.normalizeParts("part zero zero four"),"part004");
  assert.equal(Scope.normalizeParts("part oh one two"),"part012");
  for(const text of ["zero zero four","part zero four","part zero zero four five"])
    assert.equal(Scope.normalizeParts(text),text);
});
test("dispatch population is explicit",()=>{
  const question=n=>"How many dispatchable orders are there across "+n+"disruptions?";
  assert.ok(interpret(question("")).showFamilies);
  assert.ok(interpret(question("all 11 ")).wholeStudy);
  for(const n of ["only five ","most ","9 "])assert.equal(interpret(question(n)).topic,"unsupported");
});
test("fallback requires one catalog match and a complete supported request",()=>{
  assert.equal(localReading("Which partners are worth phone outreach if I have twenty minutes available?",null,catalog).topic,"calls");
  assert.equal(localReading("What does short dated stock look like for us?",null,catalog).topic,"dashboard");
  for(const q of ["Did anyone make outreach in ten minutes?","What was our short dated stock last week?",
    "Can we do outreach in ten or twenty minutes?","Do not show short dated stock."])
    assert.equal(localReading(q,null,catalog),null);
});

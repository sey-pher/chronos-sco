"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {interpret,answer}=require("../web/sco-assistant.js");
test("a named policy preserves the list operation through a policy-only follow-up",()=>{
  for(const name of ["arrival","requested ship date","bottleneck use"]){
    const first=interpret("Which orders are deferred under "+name+" in the critical scenario?");
    assert.equal(first.orderList,"deferred");
    const next=interpret("And the recommended plan?",first);
    assert.equal(next.orderList,"deferred");
    assert.ok(next.changedOrders);
    assert.ok(!next.policy);
  }
});
const language=require("../web/desk-language.js");
const catalog=require("../web/desk-language.json");
test("local explanations require a verified subject and no additional conditions",()=>{
  const prev={topic:"lot",product:"PART004"};
  const local=(q,context)=>language.localReading(q,context,catalog)?.question;
  assert.equal(local("What is the justification for that?",prev),"Why?");
  assert.equal(local("Which first eligible batch is available for part zero zero four?"),"Which PART004 lot ships first?");
  assert.equal(local("Was there outdoor moisture?"),"What is the humidity reading?");
  assert.equal(local("Which specific commitments show the fallout of all bottleneck batches?"),"Which orders change under the severe shortage?");
  for(const q of ["What is the basis for this?","What was the outdoor moisture in May?",
    "Which first eligible batch is available for part four in 72h?",
    "Which first usable batch is available for part four if only one?","Report the moisture level and ship now."])
    assert.equal(local(q),undefined);
});
test("ranking is across policies, not the radio button; distinguish condition and comparison",()=>{
  const screen={topic:"rescue",rescueCase:"critical",policy:"Urgent first, then arrival"};
  assert.equal(interpret("Which plan keeps the most orders ready?",{},screen).rank,"most");
  assert.equal(interpret("Which option keeps the fewest orders ready?",{},screen).rank,"fewest");
  assert.equal(interpret("How many orders are ready if we also lose the substitute lot?",{},screen).topic,"unsupported");
  assert.equal(interpret("How many orders are ready if we keep the critical lot?",{},screen).topic,"unsupported");
  assert.equal(interpret("How many orders are ready under requested ship date?",{},screen).policy,"Urgent first, then requested date");
  assert.equal(interpret("Plan calls for two hours and a half").budget,150);
});
const rescue={topic:"rescue",rescueCase:"critical",policy:"Urgent first, then arrival"};
const lots={topic:"lot",product:"PART004",date:"2030-01-01",expires:"2030-01-25"};
const view={topic:"resilience",world:0};
test("complement of a held lot is bound before the visible scenario",()=>{
  for(const rescueCase of ["critical","no-impact","severe"]) {
    const screen={...rescue,rescueCase};
    assert.equal(interpret("We lost the critical PART001 lot. The others are unusable. Can we protect all urgent orders?",{},screen).rescueCase,"severe");
    for(const change of ["the following lot is held too","demand doubled","we have 30 urgent orders","all 83 orders are urgent"])
      assert.equal(interpret("The critical PART001 lot is held and "+change+". Can we protect all urgent orders?",{},screen).topic,"unsupported");
  }
  assert.equal(interpret("The rest are gone. How many urgent orders are protected?",rescue,rescue).rescueCase,"severe");
  assert.equal(interpret("The critical PART001 lot is partly available. Can we protect all urgent orders?",{},rescue).topic,"unsupported");
  assert.equal(interpret("Can we protect 26 urgent orders with this plan?",{},rescue).expectedUrgent,26);
});
test("expiry accepts whole UTC days and refuses vague boundaries",()=>{
  for(const span of ["3d","three days","72 h","72h","72 hours"]) {
    const intent=interpret("Which PART004 lot ships first in "+span+"?",{},lots);
    assert.equal(intent.projection.through,lots.expires);
    assert.match(answer(intent).text,/would fail/);
  }
  for(const span of ["in 73h","next Wed","for the 22nd","this Xmas","for next May"])
    assert.equal(interpret("Which PART004 lot ships first "+span+"?",{},lots).topic,"unsupported");
});
test("no time-only calls or identical receipt if an input changes",()=>{
  for(const state of ["closed","unreachable","on holiday","not taking calls"])
    assert.equal(interpret("Who should I call in 20 minutes if Cocoa Ridge is "+state+"?").reason,"call-constraint");
  assert.equal(interpret("Who should I call in 20 minutes?").topic,"calls");
  assert.equal(interpret("Compare the inclusive receipt if the incoming quantity is halved.").reason,"receipt-input");
});
test("only complete, supported populations can use a stability aggregate",()=>{
  const question=q=>interpret(q,null,view);
  assert.ok(question("How many orders stay ready across all eleven scenarios?").wholeStudy);
  assert.ok(question("How many orders stay ready in every reserved scenario?").reservedSet);
  for (const op of ["are never ready","stay ready with v3","will be ready at least once","will be ready on average"])
    assert.equal(question("How many orders "+op+" across all 11 scenarios?").topic,"unsupported");
  assert.equal(question("How many orders stay ready across the first two scenarios?").topic,"unsupported");
});
test("a change of target cannot inherit a previous subset",()=>{
  const prev={...rescue,orderList:"deferred",metric:"deferred"};
  assert.equal(interpret("How many with the 60-ready plan?",prev,rescue).readyTarget,60);
  assert.equal(interpret("How many of those are not ready in the recommended plan?",prev,rescue).topic,"unsupported");
});

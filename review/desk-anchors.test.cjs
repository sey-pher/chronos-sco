"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const assistant=require("../web/sco-assistant.js");
const lot={topic:"lot",product:"PART004",date:"2026-12-11",expires:"2027-01-04"};
const critical={topic:"rescue",rescueCase:"critical"};
const frame=(text,last={},view=critical)=>assistant.interpret(text,last,view);
test("The delay follows a dated lot only while its snapshot stays in scope",()=>{
 const prev=assistant.answer(frame("Does this lot pass its expiry check in two days?",{},lot)).context;
 const query="And if the shipment slips by another day?";
 const next=frame(query,prev,lot);
 assert.equal(next.projection?.effective,"2026-12-14");
 assert.match(assistant.answer(next).text,/3 days.*would fail/);
 for(const other of [{...lot,product:"PART001"},{...lot,date:"2026-12-12"},{...lot,expires:"2027-01-05"}])
   assert.equal(frame(query,prev,other).projection,undefined);
 assert.equal(frame(query,{},lot).projection,undefined);
 assert.equal(frame("If the shipment slips by another half day?",prev,lot).projection,undefined);
});
test("A count claim requires two verified comparisons and fails closed before any number",()=>{
 for(const num of ["two","four","6","seven","23"]){
   const q="The remaining "+num+" PART001 batches are blocked. Can we protect all urgent orders?";
   const bound=frame(q);
   assert.equal(bound.topic,"rescue");
   assert.equal(bound.rescueCase,"severe");
   assert.ok(bound.additionalLots>0);
   assert.equal(assistant.answer(bound,{}).status,"unsupported");
   assert.equal(frame(q,{population:"altered"}).topic,"unsupported");
   assert.equal(frame(q,{},{topic:"rescue",rescueCase:"no-impact"}).topic,"unsupported");
 }
});
test("Changing an inventory assumption cannot reset revised demand",()=>{
 const q="Only the critical lot remains blocked. Are the same rush orders covered?";
 assert.equal(frame(q).rescueCase,"critical");
 assert.equal(frame(q,{population:"altered"}).topic,"unsupported");
 assert.equal(frame(q,{},null).topic,"unsupported");
});

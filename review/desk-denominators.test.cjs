"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const assistant=require("../web/sco-assistant.js");
const lot={topic:"lot",product:"PART004",date:"2026-12-11",expires:"2027-01-04"};
const critical={topic:"rescue",rescueCase:"critical"};
const check=time=>assistant.interpret("Would the displayed PART004 lot pass its expiry check in "+time+"?",{},lot);
const assess=(s,last={},view=critical)=>assistant.interpret(s+". Can we protect all urgent orders?",last,view);
test("Calendar offsets are exact whole days, based on the displayed lot snapshot",()=>{
 for (const offset of ["72 hours","seventy-two hours","three days","one day plus 48 hours","two days plus another 24 hours"]){
   const i=check(offset);
   assert.equal(i.projection.effective,"2026-12-14");
   assert.equal(i.projection.through,"2027-01-04");
   assert.match(assistant.answer(i).text,/would fail/);
 }
 assert.match(assistant.answer(check("forty eight hours")).text,/would still clear/);
 assert.equal(check("a fortnight").projection.effective,"2026-12-25");
 assert.match(assistant.answer(check("three days from today")).text,/If .*today.*snapshot date.*would fail/);
 for(const offset of ["three weeks or two days","a few days","2 hours","48.5 hours","24 hours before noon","zero days","two days plus 2 hours","two days in three days","three days from tomorrow"]){
   assert.equal(check(offset).projection,undefined,offset);
 }
});
test("A total stock loss can be explicit or cover the full complement of a known held lot",()=>{
 for(const s of ["No usable PART001 left anywhere in the warehouse","There are no available units of PART001 left","The critical PART001 lot is lost. No other lot is usable","The critical lot is held. None of the remaining lots can be used"]){
   assert.equal(assess(s).rescueCase,"severe",s);
 }
 for(const s of ["The rest of the PART001 stock is gone","Since then we have lost every remaining unit of PART001","No other batch can be used"]){
   assert.equal(assess(s,critical).rescueCase,"severe",s);
   assert.equal(assess(s).topic,"unsupported",s);
   assert.equal(assess(s,critical,{topic:"rescue",rescueCase:"no-impact"}).topic,"unsupported",s);
 }
 for(const s of ["No available PART001 left in one warehouse","There is no usable PART001 left in aisle A","There is no usable PART001 left anywhere in the warehouse except the returns area","Not all remaining PART001 lots are held"]){
   assert.equal(assess(s).topic,"unsupported",s);
 }
 assert.equal(assess("No usable PART001 left",{...critical,population:"altered"}).topic,"unsupported");
});

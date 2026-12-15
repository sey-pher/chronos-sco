"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const desk=require("../web/sco-assistant.js");
const scope=require("../web/desk-scope.js");
const view=policy=>Object.freeze({topic:"rescue",rescueCase:"critical",policy:"Urgent first, then "+policy});
const first=view("requested date"),last=view("bottleneck use");
const prior=Object.freeze({...first,changedOrders:true,metric:"deferred",orderList:"deferred"});
const switched=scope.reselect(prior,first,last);
test("An elliptical list follows the new policy and never carries an old row or comparison",()=>{
  assert.deepEqual(switched,{...last,followList:"deferred"});
  for(const text of ["And now which ones?","Which orders now?","Now, which ones?","¿y ahora cuáles?","¿Cuáles pedidos ahora?"]){
    const i=desk.interpret(text,switched,last);
    assert.equal(i.policy,last.policy,text);
    assert.equal(i.orderList,"deferred",text);
    assert.equal(desk.answer(i,{}).status,"unavailable");
  }
  const both=scope.reselect({...prior,orderList:"affected"},first,last);
  assert.equal(desk.interpret("Which ones?",both,last).orderList,"affected");
});
test("A list has no implicit scope after a reset, a topic switch or a different scenario",()=>{
  for(const previous of [null,{topic:"lot"},last,{...prior,population:"altered"},{...prior,rescueCase:"severe"},{...prior,changedOrders:false,orderList:null}]){
    const next=scope.reselect(previous,first,last);
    assert.equal(next.followList,undefined);
    assert.notEqual(desk.interpret("Which ones?",next,last).topic,"rescue");
  }
  assert.equal(scope.reselect(prior,first,null),null);
  assert.equal(scope.reselect(prior,first,{...last,rescueCase:"severe"}).followList,undefined);
  assert.notEqual(desk.interpret("Which ones?",switched,{topic:"rescue",pending:true}).topic,"rescue");
});
test("An active list never absorbs a new qualifier, instruction or count",()=>{
  for(const text of ["And now which ones? Cancel them.","Which ones except two?","¿Y ahora cuáles? Cambia el stock."]){
    assert.notEqual(desk.interpret(text,switched,last).orderList,"deferred",text);
  }
  const total=desk.interpret("Of all 83, how many are not ready in this plan?",switched,last);
  assert.equal(total.metric,"blocked");
  assert.equal(total.changedOrders,false);
});

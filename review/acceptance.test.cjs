"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {verifyLot, verifyAnswer} = require("./verify-rescue.cjs");
test("compare expiry by instant, reject missing offsets and different lots", () => {
  const x = {id:"a", quantity:93, expiresAt:"2027-01-04T16:46:00+00:00"};
  verifyLot({...x,expiresAt:"2027-01-04T17:46:00+01:00"},x);
  for (const other of [{quantity:70},{id:"b"},{expiresAt:"2027-01-04T16:46:00"},{expiresAt:"2027-01-04T17:46:00Z"}]) {
    assert.throws(() => verifyLot({...x,...other},x));
  }
});
test("same count cannot substitute a different policy or order set", () => {
  const data = {order_labels:{a:{customer:"A",date:"11"},b:{customer:"B",date:"12"}}};
  const plan = {policy:"Selected", deferred:["a"]};
  verifyAnswer("Selected\n• A · 11 · test",data,plan);
  for (const reply of ["Selected\n• B · 12 · test","Other\n• A · 11 · test","Selected"]) {
    assert.throws(() => verifyAnswer(reply,data,plan));
  }
});

"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {interpret}=require('../web/sco-assistant.js');
const examples={
  severe:['PART001 stock is zero','PART001 stock = 0','We have zero units of PART001 left',
    'All usable PART001 inventory is zero','PART001 stock is exactly 0','The entire stock of PART001 is unavailable',
    'All PART001 lots are held','No usable PART001 stock remains','Every PART001 batch is frozen',
    'PART001 stock is 0 units','We have no PART001 units left','All PART001 stock is gone'],
  clarify:["PART001 stock isn't zero",'PART001 stock is not zero','PART001 stock is above zero',
    'PART001 stock > 0','PART001 stock != 0','PART001 stock ≥ 0','PART001 stock is non-zero',
    'PART001 stock is not not zero','It is not true that PART001 stock is zero',
    'PART001 stock is not completely unavailable','Not all PART001 stock is lost','PART001 stock is not depleted',
    'We have zero damaged PART001 units','Zero PART001 units are damaged','Zero PART001 units are held',
    'PART001 stock is zero in one warehouse','At the west depot PART001 stock is zero',
    'PART001 stock is zero or we could have a replacement lot','One PART001 lot has zero units and a substitute exists',
    'All PART001 units are lost but a substitute exists','No PART001 units are available at this location',
    'We have just four PART001 units in stock','Only a handful of PART001 units remain',
    'There are three units of PART001','A few PART001 units are still usable','PART001 has some stock',
    'PART001 stock is low','There is still a little PART001 stock','Some PART001 inventory survives',
    'PART001 stock is 1','We have a single unit of PART001 left','PART001 still has twelve units',
    'We have one usable PART001 unit','PART001 inventory is positive','Half of PART001 is held',
    'We have 0.5 units of PART001','PART001 supply is down to ten','Some PART001 stock is available and some is held',
    'PART001 stock is zero but PART004 has a substitute','We have no shortage of PART001',
    'No PART001 lots are held','None of the PART001 stock is blocked',
    'All PART001 stock is available','PART001 stock is not unavailable',
    'We lost the critical PART001 lot and also have a substitute','All PART001 lots are lost except one',
    'We cannot assume that PART001 stock is zero','There are still some units of PART001',
    'The number of unusable PART001 units is zero','We have a small amount of PART001 left',
    'We retain two PART001','We have a single PART001 unit','Inventory of PART001: 7',
    'We have a limited supply of PART001','We have no PART001 units to spare',
    'We still have a few PART001','PART001 is neither empty nor full',
    'There is a little PART001 remaining','We have more than zero units of PART001',
    'We have one PART001 unit','PART001 stock has not run out','None of the damaged PART001 stock is usable']
};
test('one lot with a replacement differs from two conflicting conditions',()=>{
  for(const q of ['What changes if the critical lot has a substitute?',
    'With a replacement lot available, how many orders can the recommended plan keep ready?'])
    assert.equal(interpret(q).rescueCase,'no-impact');
});
test('a condition may follow the question rather than precede it',()=>{
  const view={topic:'rescue',rescueCase:'no-impact',policy:'Urgent first, then arrival'};
  for(const q of ['How many orders can we protect with a small quantity of PART001?',
    'How many orders are ready when we still have a supply of PART001?',
    'How many urgent orders are safe if PART001 stock is above zero?'])
    assert.equal(interpret(q,null,view).reason,'condition',q);
});
for(const rescueCase of ['critical','no-impact','severe']){
  const view={topic:'rescue',rescueCase,policy:'Urgent first, then requested date'};
  for(const [expected,conditions] of Object.entries(examples))test(rescueCase+' / '+expected,()=>{
    const misses=[];
    for(const text of conditions){
      const q=text+'. Can we guarantee all urgent orders?';
      const i=interpret(q,null,view);
      const observed=i.topic==='unsupported'&&['condition','one-product','comparison-scope'].includes(i.reason)?'clarify':i.rescueCase||i.topic;
      if(expected!==observed)misses.push([text,observed]);
    }
    assert.deepEqual(misses,[]);
  });
}

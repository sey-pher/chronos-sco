"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const desk=require('../web/desk-scope.js');
const assistant=require('../web/sco-assistant.js');
const language=require('../web/desk-language.js');
const catalog=require('../web/desk-language.json');
const screen={topic:'rescue',rescueCase:'critical',policy:'Urgent first, then requested date'};
const check=q=>assistant.interpret(q,{},screen);
const ask=p=>check(p+'. Can we protect all urgent orders?');

test('An upper or lower bound is not a proof of zero changes',()=>{
 for(const quantifier of ['No fewer than','No more than','At most','At least','Not all but','No less than','More than']){
  for(const n of ['one','two','six','6','several','ten']){
   const i=ask(quantifier+' '+n+' urgent orders were replaced');
   assert.match(i.reason,/^population/);
   assert.equal(i.context.population,'altered');
  }
 }
});
test('A later clause has the same scope irrespective of digits or words',()=>{
 for(const changed of ['two','six','6','several','many','twenty']){
  for(const join of [', but ','; ','. However, ',' and '])
   assert.match(ask('No urgent orders were cancelled'+join+changed+' were replaced').reason,/^population/);
 }
});
test('Subset/count proof, negated return and stock context remain independent',()=>{
 assert.match(ask('The first 20 urgent orders are unchanged').reason,/^population/);
 assert.equal(ask('None of the 30 urgent orders were replaced').expectedUrgent,30);
 assert.equal(ask('The same 25 urgent orders remain').expectedUrgent,25);
 assert.equal(ask('Assume a severe shortage. The urgent list is unchanged').rescueCase,'severe');
 const prev=ask('Two urgent orders were replaced').context;
 const next=assistant.interpret('Can we cover this list, not the original urgent orders?',prev,screen);
 assert.equal(next.context.population,'altered');
 assert.equal(assistant.interpret('How many urgent orders are protected?',next.context,screen).reason,'population');
 assert.equal(assistant.interpret('How many of the original 25 urgent orders are protected?',next.context,screen).populationRestored,true);
});
test('Prove zero changes and retain the meaning of a positive replacement',()=>{
 for(const n of ['0','zero','two','6']){
  for(const p of [n+' urgent orders were replaced','We replaced '+n+' urgent orders','We replaced '+n+' of the 25 urgent orders','If we replace '+n+' urgent orders, can we protect all urgent orders?']){
   const r=p.endsWith('?')?check(p):ask(p);
   if(['0','zero'].includes(n))assert.equal(r.topic,'rescue',p);
   else assert.match(r.reason,/^population/,p);
  }
 }
});
test('Projection uses a closed vocabulary and no IDs, locations, free text or arbitrary counts',()=>{
 const project=language.populationProjection;
 assert.equal(project('Urgent orders: contact FIRSTNAME at 1234567. Can we cover them?'),null);
 assert.equal(project('Can we protect urgent orders at CustomerX?',{}),null);
 const data=project('Not all urgent orders were replaced, only 6. Can we protect all urgent orders?',{population:'altered',hidden:'secret'});
 assert.equal(data.context,'revised');
 assert.ok(data.scope.every(k=>catalog.scopeSymbols.includes(k)));
 assert.ok(!JSON.stringify(data).includes('secret')&&!JSON.stringify(data).includes('6'));
 assert.deepEqual(data.scope.slice(0,2),['NEG','ALL']);
 assert.equal(project('No urgent orders were replaced. Can we protect all urgent orders?',{}).scope[0],'NO');
});
test('Provider cannot override a refusal or supply numbers',()=>{
 const stop=ask('No fewer than two urgent orders were replaced');
 for(const result of ['unchanged','wrong',null,'25/25',{choice:'unchanged'}])
   assert.equal(language.reconcilePopulation(stop,result,null),stop);
 const write=check('Please replace the first urgent order.');
 assert.equal(write.reason,'write');
 assert.equal(language.reconcilePopulation(write,'changed',null),write);
 assert.equal(desk.populationScope('not every urgent order was replaced. can we protect all urgent orders?').state,'unknown');
});

'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const desk=require('../web/sco-assistant.js');
const language=require('../web/desk-language.js');
const scope=require('../web/desk-scope.js');
const view={topic:'rescue',rescueCase:'critical',policy:'Urgent first, then requested date'};
const parse=(q,ctx={})=>desk.interpret(q,ctx,view);

test('Exclusions and additions cannot inherit full-group protection or restore it in a follow-up',()=>{
 for(const qualifier of ['except two','apart from one','other than the first one','except for the last three','excluding two','excluding the first one','not counting two','less two','+ 2','−2','- 1','but not the first one','as well as one more','including a new one','save for one','minus four','with the exception of one']){
  const q='Can the selected plan protect all urgent orders '+qualifier+'?';
  const intent=parse(q);
  const a=desk.answer(intent);
  assert.equal(a.status,'unsupported',q);
  assert.match(a.text,/original urgent order set/,q);
  assert.doesNotMatch(a.text,/\d+\s*(?:\/|of)\s*\d+/i,q);
  assert.equal(language.reconcilePopulation(intent,'unchanged',{}),intent);
  const next=scope.retainPopulation(a.context,{...view});
  assert.equal(parse('How many urgent orders are protected?',next).topic,'unsupported',q);
  assert.equal(parse('How many of the original urgent orders are protected?',next).populationRestored,true,q);
 }
});
test('Set operators are scoped before conditional clauses are separated',()=>{
 for(const suffix of ['in the recommended plan','under the current scenario','on the selected plan','using the bottleneck policy']){
   assert.match(parse('Can we protect all urgent orders minus two '+suffix+'?').reason,/^population/,suffix);
 }
 assert.equal(parse('Can we protect all urgent orders with two lots unavailable?').reason,'condition');
 for(const q of ['If demand is unchanged, can we protect all urgent orders except two?',
 'Can we cover all urgent orders except two if the critical lot is held?',
 'Excluding one, can we cover all urgent orders?',
 'Can we protect all but two urgent orders?']){
   assert.match(parse(q).reason,/^population/,q);
 }
});
test('Unqualified groups, stock constraints and policy comparisons stay distinct',()=>{
 for(const q of ['Can we cover all urgent orders?', 'Zero urgent orders were replaced. Can we protect all urgent orders?',
 'How many orders are deferred under the selected plan but not the recommended plan?']){
   assert.equal(parse(q).topic,'rescue',q);
 }
 assert.equal(parse('All PART001 lots are unavailable. Can we protect all urgent orders?').rescueCase,'severe');
 assert.equal(parse('Every PART001 lot except the largest is held. Can we protect all urgent orders?').reason,'condition');
 assert.equal(parse('Please replace the first urgent order.').reason,'write');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { cents, reconcile, snapshot, forecast, localDate, previousMonth, renderDaily } from '../packages/finance.mjs';
import { canDial, validateIntent, reportKey } from '../packages/planning.mjs';
const tx = (id, amountCents, overrides={})=>({id,amountCents,date:'2026-11-24',currency:'USD',pending:false,kind:'spending',...overrides});
const coverage = [{initialized:true,ingestedAt:'2026-11-28T02:00Z',providerUpdatedAt:'2026-11-28T01:00Z',stale:false}];
const facts = (transactions,extra={})=>snapshot({transactions,budgetCents:200000,date:'2026-11-27',coverage,watermark:'2026-11-26T00:00Z',...extra});
test('exact money and labeled pacing',()=>{
  assert.equal(cents('2000.00'),200000); assert.equal(cents('-0.01'),-1);
  assert.throws(()=>cents('1.234'));
  const f=facts([tx('a',175000)]);
  assert.equal(f.remainingCents,25000);assert.equal(f.consumedBps,8750);
  assert.match(renderDaily(f)[0],/87.5% consumed/);
  assert.equal(facts([], {budgetCents:0}).consumedBps,null);
});
test('baseline, pending posting, revision and removal',()=>{
  let rows=reconcile([],{added:[tx('pending',1000,{pending:true})],modified:[],removed:[]},{baseline:true,observedAt:'2026-11-25T00:00Z'});
  rows=reconcile(rows,{added:[tx('posted',1200,{pendingId:'pending'})],modified:[],removed:[]},{observedAt:'2026-11-26T00:00Z'});
  assert.equal(facts(rows).spentCents,1200);assert.equal(facts(rows).newPurchases.length,0);
  rows=reconcile(rows,{added:[],modified:[tx('posted',1500,{pendingId:'pending'})],removed:[]},{observedAt:'2026-11-27T00:00Z'});
  assert.equal(facts(rows).spentCents,1500);
  rows=reconcile(rows,{added:[],modified:[],removed:['posted']},{observedAt:'2026-11-28T00:00Z'});
  assert.equal(facts(rows).spentCents,0);
});
test('refund offsets spending; cash-flow movements excluded',()=>{
  const rows=[tx('purchase',10000),tx('refund',-2000,{kind:'refund'}),tx('cardpay',10000,{kind:'card_payment'}),tx('transfer',50000,{kind:'transfer'}),tx('rent',120000,{kind:'rent'}),tx('pending',5000,{pending:true})];
  assert.equal(facts(rows).spentCents,8000);assert.equal(facts(rows).pendingCents,5000);
});
test('stale provider, empty coverage and old discovery are honest',()=>{
  const f=facts([tx('late',2000,{date:'2026-10-31',firstSeen:'2026-11-27T01:00Z'})],{coverage:[...coverage,{initialized:true,ingestedAt:'2026-11-28T02:00Z',providerUpdatedAt:'2026-10-01T00:00Z',stale:true}]});
  assert.equal(f.spentCents,0);assert.equal(f.newPurchases[0].olderPurchase,true);assert.equal(f.complete,false);
  assert.ok(!renderDaily(f).join(' ').includes('No new purchases'));
  assert.equal(facts([],{coverage:[]}).complete,false);
});
test('Pacific month boundaries, leap month and DST',()=>{
  assert.equal(localDate('2026-12-01T07:59:00Z'),'2026-11-30');
  assert.equal(localDate('2026-03-09T06:59:00Z'),'2026-03-08');
  assert.equal(previousMonth('2024-03-01').days,29);
  assert.equal(previousMonth('2026-01-01').start,'2025-12-01');
  assert.equal(reportKey('daily','2026-12-01T07:59:00Z'),'daily:2026-11-30');
});
test('cash flow requires confirmed data',()=>{
  const input={balanceCents:100000,balanceKnown:true,balanceDate:'2026-11-27',coverageConfirmed:true,obligations:[{id:'card',date:'2026-11-28',amountCents:62000,confirmed:true,includedInBalance:false}],income:[],through:'2026-11-28',proposedTransferCents:50000};
  assert.equal(forecast(input).availableCents,38000);assert.equal(forecast(input).afterTransferCents,-12000);assert.equal(forecast(input).lowestAfterTransferCents,-12000);
  assert.equal(forecast({...input,balanceKnown:false}).certain,false);
  assert.equal(forecast({...input,income:[{id:'pay',date:'2026-11-28',confirmed:true,includedInBalance:false,amountCents:80000}]}).afterTransferCents,68000);
});
test('only allowed intents and current owned IDs',()=>{
  const context={version:2,expectedVersion:2,questionIds:['q'],transactionIds:['t'],eventIds:['e']};
  assert.throws(()=>validateIntent({type:'execute_sql',sql:'DROP TABLE owners'},context));
  assert.throws(()=>validateIntent({type:'answer_question',questionId:'invented',answer:'yes'},context));
  assert.throws(()=>validateIntent({type:'answer_question',questionId:'q',answer:'yes',sql:'x'},context));
  assert.throws(()=>validateIntent({type:'answer_question',questionId:'q',answer:'yes'},{...context,expectedVersion:1}));
  assert.equal(validateIntent({type:'answer_question',questionId:'q',answer:'merchant text is data'},context).questionId,'q');
});
test('busy, answered, quiet and AI outage prevent dialing',()=>{
  const state={consent:true,aiAvailable:true,quiet:false,allowQuietBypass:false,severity:'important',questionState:'open',callsToday:0,cap:1};
  assert.equal(canDial(state),true);
  for(const patch of [{questionState:'answered'},{questionState:'deferred'},{aiAvailable:false},{quiet:true},{callsToday:1},{consent:false}]) assert.equal(canDial({...state,...patch}),false);
});

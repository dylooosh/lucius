import test from 'node:test';import assert from 'node:assert/strict';
import {validateAlertPolicy,alertQuietTime,paymentAlertCandidates,recheckAlertAction} from '../packages/alert-policy.mjs';
const policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-11-01T00:00Z'};
const tx=(id,amountCents,patch={})=>({id,amountCents,kind:'spending',date:'2026-11-20',firstSeen:'2026-11-20T20:00Z',pending:false,knownAtBaseline:false,...patch});
test('Payment thresholds are strictly greater, and payment size alone never establishes fraud or critical risk',()=>{
 const result=paymentAlertCandidates([tx('equal-text',12000),tx('text',12001),tx('equal-call',26000),tx('call',26001)],policy,{sourceFresh:true,now:'2026-11-20T20:00Z'});
 assert.deepEqual(result.map(r=>[r.transactionId,r.call]),[['text',false],['equal-call',false],['call',true]]);assert.ok(result.every(r=>r.severity==='important'));
});
test('Baseline, pending, removed, expected, acknowledged and excluded payments do not create nuisance alerts',()=>{
 const ignored=[tx('baseline',50000,{knownAtBaseline:true}),tx('pending',50000,{pending:true}),tx('removed',50000,{removed:true}),tx('old',50000,{firstSeen:'2026-10-30T20:00Z'}),tx('expected',50000),tx('acked',50000),...policy.excludedKinds.map(kind=>tx(kind,50000,{kind}))];
 assert.deepEqual(paymentAlertCandidates(ignored,policy,{sourceFresh:true,expectedIds:['expected'],acknowledgedIds:['acked']}),[]);
 assert.deepEqual(paymentAlertCandidates([tx('new',50000)],policy,{sourceFresh:false}),[]);
 const unknown=paymentAlertCandidates([tx('unknown',50000,{kind:'unclassified'})],policy,{sourceFresh:true,now:'2026-11-20T20:00Z'});assert.equal(unknown[0].classificationUnresolved,true);
 for(const detailed of ['LOAN_PAYMENTS_CAR_PAYMENT','LOAN_PAYMENTS_CREDIT_CARD_PAYMENT']){
  const repayment=tx('repayment',50000,{kind:'unclassified',raw:{personal_finance_category:{primary:'LOAN_PAYMENTS',detailed,confidence_level:'HIGH'}}});
  assert.deepEqual(paymentAlertCandidates([repayment],policy,{sourceFresh:true,now:'2026-11-20T20:00Z'}),[]);
  assert.equal(repayment.kind,'unclassified'); // Alert exclusion does not settle accounting.
 }
});
test('Overnight alerts wait until their configured Pacific boundary, including across both DST transitions',()=>{
 for(const [now,due]of [['2026-11-20T08:00Z','2026-11-20T14:00:00.000Z'],['2026-03-08T08:30Z','2026-03-08T13:00:00.000Z'],['2026-11-01T07:30Z','2026-11-01T14:00:00.000Z']])assert.deepEqual(alertQuietTime(now,policy),{quiet:true,nextAllowedAt:due});
 assert.equal(alertQuietTime('2026-11-20T15:00Z',policy).quiet,false);
 const event=paymentAlertCandidates([tx('night',50000)],policy,{sourceFresh:true,now:'2026-11-20T08:00Z'})[0];assert.equal(event.heldForQuietHours,true);assert.equal(event.dueAt,'2026-11-20T14:00:00.000Z');
});
test('Delivery rechecks acknowledgement, deferral, quiet hours and call opt-out instead of trusting an old queue decision',()=>{
 const args={event:{status:'open',evidence:{amountCents:50000,transactionId:'current'}},question:{state:'open'},policy,currentTransaction:tx('current',50000),sourceFresh:true,callsToday:0,callCap:2,callCooldownMs:60000,now:'2026-11-20T16:00Z'};
 assert.equal(recheckAlertAction(args).call,true);
 assert.equal(recheckAlertAction({...args,callsOptOut:true}).call,false);
 assert.equal(recheckAlertAction({...args,callsToday:2}).call,false);
 assert.equal(recheckAlertAction({...args,lastCallAt:'2026-11-20T15:59:30Z'}).call,false);
 assert.equal(recheckAlertAction({...args,currentTransaction:tx('current',50000,{kind:'rent'})}).allowed,false);
 assert.equal(recheckAlertAction({...args,sourceFresh:false}).allowed,false);
 assert.equal(recheckAlertAction({...args,currentTransaction:tx('other',50000)}).reason,'wrong_transaction');
 for(const state of ['answered','deferred','suppressed'])assert.equal(recheckAlertAction({...args,question:{state}}).allowed,false);
 assert.equal(recheckAlertAction({...args,event:{...args.event,status:'acknowledged'}}).allowed,false);
 assert.equal(recheckAlertAction({...args,now:'2026-11-20T08:00Z'}).reason,'quiet_hours');
 assert.throws(()=>validateAlertPolicy({...policy,quietHoursBypass:true}),/quiet_hours/);
});

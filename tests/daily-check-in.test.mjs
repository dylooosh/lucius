import test from 'node:test';import assert from 'node:assert/strict';
import {snapshot} from '../packages/finance.mjs';import {activityFingerprint,dailyCheckIn,validateDailyCheckIn,dailyFactRefs} from '../packages/daily-check-in.mjs';
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {planReply} from '../packages/conversation.mjs';
const txs=[{id:'synthetic',date:'2026-11-01',kind:'spending',category:'Food',amountCents:70000,pending:false}];
function facts(date,rows=txs){const result=snapshot({date,transactions:rows,budgetCents:100000,coverage:[{initialized:true,ingestedAt:'2026-11-11T18:00Z',providerUpdatedAt:'2026-11-11T17:00Z',stale:false}],watermark:'2026-11-01T00:00Z'});result.postedActivityFingerprint=activityFingerprint(rows,result);return result;}
test('Every reconciled daily check-in must include actual spending, budget, remaining and both pacing measures',()=>{
 const current=facts('2026-11-11'),contract=dailyCheckIn(current);
 assert.throws(()=>validateDailyCheckIn(['Everything is quiet.'],contract),/missing_required_fact/);
 const templates=['Actual {{spending}} against {{budget}}; {{remaining}} remains.','{{consumed}} used against {{calendar}} of the calendar.'];
 validateDailyCheckIn(templates,contract);
 for(const ref of contract.requiredRefs)assert.throws(()=>validateDailyCheckIn(templates.map(t=>t.replace('{{'+ref+'}}','omitted')),contract),/missing_required_fact/);
 const zero=dailyCheckIn({...current,budgetCents:0,consumedBps:null});assert.ok(!zero.requiredRefs.includes('consumed'));
});
test('A no-spending day improves calendar pacing rather than manufacturing another quiet-day update',()=>{
 const previous=facts('2026-11-10'),current=facts('2026-11-11');
 const contract=dailyCheckIn(current,{facts:previous,created_at:'2026-11-10T20:00Z',version:1});
 assert.equal(contract.comparison.spentChangeCents,0);assert.equal(contract.comparison.paceDirection,'improving');assert.equal(contract.comparison.samePostedActivity,true);
 assert.equal(contract.communication.repeatWarning,true);assert.equal(contract.communication.quietDayClaimAllowed,true);
 assert.equal(dailyFactRefs(contract)['daily.spendingChange'],'$0.00');
 // A zero net change can hide revisions to actual charges; it is not a quiet day.
 const revisedRows=[{...txs[0],amountCents:60000},{...txs[0],id:'second',amountCents:10000}];
 const revised=dailyCheckIn(facts('2026-11-11',revisedRows),{facts:previous,created_at:'2026-11-10T20:00Z',version:1});
 assert.equal(revised.comparison.spentChangeCents,0);assert.equal(revised.comparison.samePostedActivity,false);assert.equal(revised.communication.quietDayClaimAllowed,false);
});
test('Worsening spending earns fresh attention; stale provider data cannot prove a quiet day',()=>{
 const previous=facts('2026-11-10'),rows=[...txs,{...txs[0],id:'new',amountCents:10000}];
 const current=facts('2026-11-11',rows),prior={facts:previous,created_at:'2026-11-10T20:00Z',version:1};
 const worse=dailyCheckIn(current,prior);assert.equal(worse.comparison.paceDirection,'worsening');assert.equal(worse.communication.repeatWarning,false);
 const unchanged=facts('2026-11-11');unchanged.coverage[0].providerUpdatedAt='2026-11-09T00:00Z';
 assert.equal(dailyCheckIn(unchanged,prior).communication.quietDayClaimAllowed,false);
});
test('Provisional, different-budget and different-month snapshots never produce a misleading change comparison',()=>{
 const previous=facts('2026-11-10'),current=facts('2026-11-11');
 for(const patch of [{complete:false},{budgetCents:200000},{budgetVersion:7},{refundPolicy:'original_month'},{window:{start:'2026-10-01'}}]){
  assert.equal(dailyCheckIn(current,{facts:{...previous,...patch},created_at:'2026-11-10T20:00Z',version:1}).comparison.available,false);
 }
 const incomplete=dailyCheckIn({...current,complete:false});assert.equal(incomplete.needsCoverageExplanation,true);assert.ok(!incomplete.requiredRefs.includes('spending'));assert.deepEqual(dailyFactRefs(incomplete),{});
});
test('The actual daily inference path receives sent-report changes and rejects missing metrics or mutations',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000,spendingBudgetEffectiveDate:'2026-11-01',accountCoverageConfirmed:true}]);
  await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now());INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','account','item','Synthetic checking','{}')");
  const tx={...txs[0],accountId:'account',currency:'USD',raw:{personal_finance_category:{primary:'GROCERIES',detailed:'GROCERIES',confidence_level:'HIGH'}}};
  await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','synthetic',$1)",[tx]);
  const previous={...facts('2026-11-10'),budgetVersion:null,refundPolicy:null};
  await db.query("INSERT INTO finance_snapshots(owner_id,id,period_key,version,facts,created_at) VALUES('owner','prior','daily:2026-11-10',1,$1,'2026-11-10T20:00Z')",[previous]);
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner','prior','daily:2026-11-10','text',$1,'sent')",[{snapshotId:'prior',bubbles:['Synthetic accepted review']}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0],args={db,owner,message:'Write the daily check-in',conversationPhase:'daily',reportDate:'2026-11-11'};let packet;
  const answer=bubbles=>async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles,intent_json:null})}]}]};};
  const plan=await planReply({...args,infer:answer(['{{postedSubtotal}} against {{budget}}, {{month.used}} used, {{calendar}} elapsed, {{month.gap}}.','{{week.posted}} of {{week.allowance}}, {{week.used}} used, {{week.elapsed}} elapsed, {{week.gap}}.'])});
  assert.equal(plan.bubbles.length,2);assert.equal(packet.data.dailyCheckIn.comparison.available,true);assert.equal(packet.renderFacts['month.used'],'70%');assert.equal(packet.renderFacts.consumed,undefined);
  await assert.rejects(planReply({...args,infer:answer(['A quiet day.'])}),/daily_summary_missing_required_fact/);
  await assert.rejects(planReply({...args,infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['Synthetic report'],intent_json:JSON.stringify({type:'stop_calls'})})}]}]})}),/unexpected_report_mutation/);
 }finally{await db.close();}
});

import{replyFacts,renderReply}from'../packages/reply-facts.mjs';
test('An unresolved payment cannot suppress calendar progress or the known spending percentage',()=>{
 const current={...facts('2026-11-30'),complete:false},contract=dailyCheckIn(current),refs=replyFacts({facts:current});
 assert.equal(refs.calendar,'100.0%');assert.equal(refs.postedConsumed,'70.0%');assert.equal(refs.remaining,undefined);
 const text='Accounted for {{postedSubtotal}} of {{budget}}. That is {{postedConsumed}} with {{calendar}} of the month gone.';
 validateDailyCheckIn([text],contract);assert.match(renderReply(text,refs),/70.0%/);
 assert.throws(()=>validateDailyCheckIn(['Known spending {{postedSubtotal}} against {{budget}}.'],contract),/missing_required_fact/);
});

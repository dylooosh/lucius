import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {queuePaymentAlerts} from '../packages/alert-queue.mjs';import {checkAlertTextDelivery,claimAlertCall,activeAlertCall,persistAlertText} from '../packages/alert-dispatch.mjs';
import {Ledger} from '../packages/ledger.mjs';import {deliverOne} from '../packages/delivery.mjs';import {planReply} from '../packages/conversation.mjs';
import {pauseCallsForWork,isWorkPause} from '../packages/work-pause.mjs';
const now='2026-11-20T20:00:00.000Z';
const policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-11-01T00:00Z',callCap:1,callCooldownMs:3600000};
const payment=id=>({id,kind:'spending',amountCents:30000,date:'2026-11-20',firstSeen:now,pending:false,knownAtBaseline:false,merchant:'Synthetic merchant',accountId:'account',currency:'USD',raw:{personal_finance_category:{primary:'GROCERIES',detailed:'GROCERIES',confidence_level:'HIGH'}}});
test('Work pauses expire by Pacific date, preserve requested calls, and survive replay without duplicate acknowledgements',async()=>{
 const f=await fixture();try{
  assert.equal(isWorkPause("I'm at work"),true);assert.equal(isWorkPause("I'm not at work"),false);
  await f.ledger.enqueue('owner','requested','requested_call',{},now);
  const job={id:'work-message'};
  await pauseCallsForWork(f.db,{owner:'owner',job,now});
  assert.deepEqual(await pauseCallsForWork(f.db,{owner:'owner',job,now}),{duplicate:true});
  const owner=(await f.db.query('SELECT * FROM owners')).rows[0];
  assert.equal(owner.settings.callsPausedDate,'2026-11-20');assert.equal(owner.settings.callsOptOut,undefined);
  assert.equal((await f.db.query("SELECT state FROM jobs WHERE kind='requested_call'")).rows[0].state,'queued');
  // A new event's eligibility returns the next Pacific day without changing settings.
  const next=await fixture();try{
   const nextJob=await next.ledger.lease(now,'2026-11-22T21:00Z',{kinds:['event_call']});
   await next.db.query("UPDATE owners SET settings=$1",[owner.settings]);
   const freshOwner=(await next.db.query('SELECT * FROM owners')).rows[0];
   assert.equal((await claimAlertCall(next.db,{...next,owner:freshOwner,job:nextJob})).allowed,false);
   assert.equal((await claimAlertCall(next.db,{...next,owner:freshOwner,job:nextJob,now:'2026-11-21T20:00Z'})).allowed,true);
  }finally{await next.db.close();}
 }finally{await f.db.close();}
});
async function fixture(ids=['payment']){
 const db=new PGlite();for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{accountCoverageConfirmed:true,spendingBudgetCents:100000,spendingBudgetEffectiveDate:'2026-11-01'}]);
 await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now());INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','account','item','Synthetic checking','{}')");
 const transactions=ids.map(payment);for(const transaction of transactions)await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item',$1,$2)",[transaction.id,transaction]);
 await queuePaymentAlerts({db,owner:'owner',transactions,policy,sourceFresh:true,now});
 const owner=(await db.query('SELECT * FROM owners')).rows[0],ledger=new Ledger(db);
 return {db,owner,ledger,transactions,policy,sourceFresh:true,now,liveCalls:true};
}
test('Call reservations serialize the daily cap and an uncertain attempt can never auto-redial',async()=>{
 const f=await fixture(['one','two']);try{
  const jobs=[];for(let n=0;n<2;n++)jobs.push(await f.ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_call']}));
  const results=await Promise.all(jobs.map(job=>claimAlertCall(f.db,{...f,job})));
  assert.equal(results.filter(r=>r.allowed).length,1);assert.equal((await f.db.query("SELECT count(*) FROM audit_log WHERE action='alert_call_reserved'")).rows[0].count,1);
  const job=jobs[results.findIndex(r=>r.allowed)];
  assert.equal((await claimAlertCall(f.db,{...f,job})).reason,'previous_dispatch_uncertain');
  assert.equal((await activeAlertCall(f.db,{...f,jobId:job.id,leaseToken:job.lease_token})).allowed,true);
  assert.equal((await activeAlertCall(f.db,{...f,jobId:job.id,leaseToken:'wrong'})).allowed,false);
  assert.equal((await activeAlertCall(f.db,{...f,jobId:job.id,leaseToken:job.lease_token,now:'2026-11-20T20:30Z',policy:{...policy,quietHours:{...policy.quietHours,startMinute:720,endMinute:780}}})).allowed,false);
 }finally{await f.db.close();}
});
test('Acknowledgement between alert bubbles stops the next bubble and cancels its associated call',async()=>{
 const f=await fixture();try{
  const job=await f.ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_text']});
  await persistAlertText(f.db,{...f,job,plan:{bubbles:['Synthetic introduction','Synthetic question'],intent:null}});
  let sends=0;
  const result=await deliverOne(f.db,{send:async()=>{
   sends++;
   await f.ledger.applyIntent({owner:'owner',messageId:'answer',providerKey:'answer',channel:'text',content:'Expected',expectedVersion:Number(f.owner.version),intent:{type:'answer_question',questionId:job.question_id,answer:'Expected'}});
   return {id:'accepted-first-bubble'};
  }},{enabled:true,keyPatterns:['alert:text:%'],beforeSend:row=>checkAlertTextDelivery(f.db,{...f,row})});
  assert.equal(sends,1);assert.equal(result.held,'resolved_or_deferred');
  const outbox=(await f.db.query("SELECT * FROM outbox WHERE key LIKE 'alert:text:%'")).rows[0];
  assert.equal(outbox.state,'cancelled');assert.equal(outbox.payload.bubbleDelivery.parts[0].providerId,'accepted-first-bubble');
  assert.equal((await f.db.query("SELECT state FROM jobs WHERE kind='event_call'")).rows[0].state,'cancelled');
  assert.deepEqual(await deliverOne(f.db,{send:async()=>{throw Error('must_not_resend');}},{enabled:true,keyPatterns:['alert:text:%']}),{empty:true});
 }finally{await f.db.close();}
});
test('Revisions and exclusions withdraw unsent drafts only with current source coverage',async()=>{
 const f=await fixture();try{
  const job=await f.ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_text']});
  await persistAlertText(f.db,{...f,job,plan:{bubbles:['Synthetic alert'],intent:null}});
  const row=(await f.db.query('SELECT * FROM outbox')).rows[0];
  assert.equal((await checkAlertTextDelivery(f.db,{...f,row,transactions:[{...f.transactions[0],amountCents:31000}]})).reason,'revised_payment');
  assert.equal((await checkAlertTextDelivery(f.db,{...f,row,sourceFresh:false})).cancel,false);
  const args={...f,owner:'owner',transactions:[{...f.transactions[0],kind:'rent'}]};
  await queuePaymentAlerts({...args,sourceFresh:false});assert.equal((await f.db.query('SELECT status FROM events')).rows[0].status,'open');
  await queuePaymentAlerts(args);assert.equal((await f.db.query('SELECT status FROM events')).rows[0].status,'resolved');
  assert.equal((await f.db.query('SELECT state FROM questions')).rows[0].state,'suppressed');assert.equal((await f.db.query('SELECT state FROM outbox')).rows[0].state,'cancelled');
 }finally{await f.db.close();}
});
test('A confirmed excluded purpose cancels a payment alert immediately, without another bank sync',async()=>{
 const f=await fixture();try{
  await f.ledger.applyIntent({owner:'owner',messageId:'rent',providerKey:'rent',channel:'text',content:'That is rent',expectedVersion:Number(f.owner.version),intent:{type:'annotate_transaction',transactionId:'payment',purpose:'rent'}});
  assert.equal((await f.db.query('SELECT status FROM events')).rows[0].status,'resolved');
  assert.equal((await f.db.query("SELECT count(*) FROM jobs WHERE state='cancelled'")).rows[0].count,2);
 }finally{await f.db.close();}
});
test('An inbound answer awaiting processing prevents dialing, while routine-question rules cannot mute important payment alerts',async()=>{
 const f=await fixture();try{
  const job=await f.ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_call']});
  await f.ledger.enqueue('owner','inbound','inbound_text',{},now);
  assert.equal((await claimAlertCall(f.db,{...f,job})).reason,'pending_owner_message');
  await f.db.exec("UPDATE jobs SET state='done' WHERE kind='inbound_text'");
  await f.db.query("INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES('owner','routine',1,$1,'2026-11-01')",[{action:'suppress_routine_questions',merchant:'Synthetic merchant'}]);
  assert.equal((await claimAlertCall(f.db,{...f,job})).allowed,true);
  await queuePaymentAlerts({...f,owner:'owner'});assert.equal((await f.db.query('SELECT status FROM events')).rows[0].status,'open');
 }finally{await f.db.close();}
});
test('GPT writes a natural alert question while the backend binds it to the exact current payment',async()=>{
 const f=await fixture();try{
  const scope={eventId:'payment-review:payment',questionId:'alert:payment',transactionId:'payment'};
  let packet,schema;
  const answer=patch=>async(_auth,request)=>{packet=JSON.parse(request.input[1].content);schema=request.text.format.schema;return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['Please check a payment dated {{alert.date}}: {{alert.amount}} at {{alert.merchant}}. Does that look right?'],intent_json:null,question_id:scope.questionId,...patch})}]}]};};
  const plan=await planReply({...f,message:'Write the scoped alert',alertScope:scope,conversationPhase:'event_text',infer:answer()});
  assert.ok(plan.reply.includes('$300.00'));assert.equal(packet.data.activeAlert.transactionId,'payment');assert.deepEqual(schema.properties.question_id.enum,[scope.questionId]);
  await assert.rejects(planReply({...f,message:'Write the scoped alert',alertScope:scope,infer:answer({question_id:'unowned'})}),/invalid_alert_question_binding/);
  await assert.rejects(planReply({...f,message:'Write the scoped alert',alertScope:{...scope,transactionId:'unowned'},infer:answer()}),/inactive_alert_scope/);
  assert.equal(packet.data.activeAlert.amountCents,30000);
 }finally{await f.db.close();}
});
test('A failed pre-send recheck queues the unsent bubble safely without pretending a network attempt happened',async()=>{
 const f=await fixture();try{
  const job=await f.ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_text']});
  await persistAlertText(f.db,{...f,job,plan:{bubbles:['One','Two'],intent:null}});
  let sends=0;
  const result=await deliverOne(f.db,{send:async()=>{sends++;return{id:'should-not-send'};}},{enabled:true,keyPatterns:['alert:text:%'],beforeSend:async()=>{throw Error('source_unavailable');}});
  assert.equal(result.held,'delivery_guard_unavailable');assert.equal(sends,0);
  const row=(await f.db.query('SELECT * FROM outbox')).rows[0];assert.equal(row.state,'queued');assert.ok(row.payload.bubbleDelivery.parts.every(p=>p.state==='queued'));
 }finally{await f.db.close();}
});
test('Text can challenge a rationale conversationally while persisted question bindings and private feedback settings remain explicit',async()=>{
 const f=await fixture();try{
  const settings={smallPurchaseBelowCents:4000,openCritiqueAboveCents:12000};
  await f.db.query("UPDATE owners SET settings=jsonb_set(settings,'{spendingFeedbackPolicy}',$1::jsonb)",[JSON.stringify(settings)]);
  const owner=(await f.db.query('SELECT * FROM owners')).rows[0];let packet;
  const infer=async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['What did the second one solve?'],intent_json:null,question_ids:[]})}]}]};};
  const plan=await planReply({...f,owner,message:'Challenge my reasoning',infer});
  assert.equal(plan.reply,'What did the second one solve?');assert.deepEqual(plan.questionIds,[]);assert.deepEqual(packet.data.spendingFeedbackPolicy,settings);
  await assert.rejects(planReply({...f,owner,message:'Challenge my reasoning',infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['A question?'],intent_json:null,question_ids:['unowned']})}]}]})}),/unknown_question_binding/);
 }finally{await f.db.close();}
});
test('late feed cannot suppress a fresh payment, larger call goes first and smaller waits for cooldown',async()=>{
 const f=await fixture([]);
 try{
  const p={...policy,callCap:3};
  const transactions=[{...payment('late'),paymentSourceFresh:false},{...payment('medium'),paymentSourceFresh:true},{...payment('large'),paymentSourceFresh:true,amountCents:60000}];
  const queued=await queuePaymentAlerts({db:f.db,owner:'owner',transactions,policy:p,sourceFresh:false,now});
  assert.equal(queued.jobs,4);
  const owner=(await f.db.query('select * from owners')).rows[0],args={...f,transactions,owner,sourceFresh:false,policy:p};
  const lease=at=>f.ledger.lease(at,'2026-11-20T22:00Z',{kinds:['event_call']});
  const first=await lease(now);assert.equal(first.payload.transactionId,'large');
  assert((await claimAlertCall(f.db,{...args,job:first})).allowed);
  const second=await lease(now);assert.equal(second.payload.transactionId,'medium');
  const hold=await claimAlertCall(f.db,{...args,job:second});assert.equal(hold.reason,'call_cooldown');
  const {rescheduleAlert}=await import('../packages/alert-dispatch.mjs');
  await rescheduleAlert(f.db,second,hold,now);
  assert.equal(await lease('2026-11-20T20:59:59Z'),null);
  const later=await lease('2026-11-20T21:00:00Z');assert.equal(later.id,second.id);
  assert((await claimAlertCall(f.db,{...args,job:later,now:'2026-11-20T21:00:00Z'})).allowed);
  assert.equal((await f.db.query("select count(*)::int n from audit_log where action='alert_call_reserved'")).rows[0].n,2);
 }finally{await f.db.close();}
});
test('bounded wording repair uses only an owned current question and never hides stale state',async()=>{
 const {repairAlert}=await import('../packages/alert-worker.mjs');
 let n=0;const fail=async()=>{n++;throw Error('invalid_alert_question_binding')};
 const check={allowed:true,currentTransaction:payment('test'),question:{id:'alert:test',state:'open',text:'Was the $300.00 Example on 2026-11-20 expected?'}};
 const result=await repairAlert(fail,check);assert.equal(n,2);assert.match(result.bubbles[0],/\$300 Example on Nov 20/);
 await assert.rejects(repairAlert(fail,{...check,allowed:false}),/invalid_alert/);
 await assert.rejects(repairAlert(async()=>{throw Error('stale_version')},check),/stale_version/);
});
test('brief purchase consultation calculates exact room and does not duplicate pending spending',async()=>{
 const {budgetScenario,counterpart}=await import('../packages/concise.mjs');
 const refs={};budgetScenario('Is $125 ok?',{budgetApplicable:true,budgetCents:100000,spentCents:55000,pendingCents:5000},refs);
 assert.equal(refs['scenario.after'],'$275.00');
 const t=payment('a'),credit={...t,id:'b',amountCents:-30000,kind:'unclassified'};
 assert.equal(counterpart(t,[t,credit]),credit);
 assert(!counterpart(t,[t,credit,{...credit,id:'c'}]));
});
test('recent plans stay out of unrelated transfers and stale or unrelated discussions',async()=>{
 const {relevantPlans}=await import('../packages/concise.mjs');
 const history=['Could I afford a weekend away?','Would $330 work?'].map(content=>({direction:'inbound',created_at:now,content}));
 assert.equal(relevantPlans(history,payment('trip'),now).length,2);
 assert.deepEqual(relevantPlans(history,{...payment('wire'),merchant:'Bank transfer'},now),[]);
 assert.deepEqual(relevantPlans(history,{...payment('other'),amountCents:80000},now),[]);
 assert.deepEqual(relevantPlans(history,payment('old'),'2026-12-10T20:00Z'),[]);
});

test('connected payment call survives the answer, disambiguates money forwarded, then recovers only a missed receipt',async()=>{
 const f=await fixture();
 try{
  const {db,ledger,owner}=f;
  const {connectVoice,reviewSpeech}=await import('../packages/voice-turn.mjs');
  const {recoverVoiceReceipts,simpleReceipt}=await import('../packages/voice-receipts.mjs');
  const {commitReply}=await import('../packages/conversation.mjs');
  const credit={...payment('credit'),amountCents:-30000,merchant:'Incoming transfer',kind:'unclassified',raw:{}};
  await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','credit',$1)",[credit]);
  const job=await ledger.lease(now,'2099-11-20T21:00Z',{kinds:['event_call']});
  assert((await claimAlertCall(db,{...f,job})).allowed);
  await db.exec("INSERT INTO call_sessions VALUES('owner','s','preparing','[]');UPDATE jobs SET payload=payload||'{\"callSessionId\":\"s\"}'::jsonb WHERE kind='event_call'");
  const args={owner:'owner',jobId:job.id,sessionId:'s',leaseToken:job.lease_token};
  await assert.rejects(connectVoice(db,{...args,leaseToken:'invalid'}),/inactive_alert_call/);
  await connectVoice(db,args);
  const session={phase:'conversation',id:'s',transactionId:'payment',questionIds:['alert:payment']};
  const pair=[payment('payment'),credit],version=Number(owner.version);
  const heard='I was passing the parcel along.';
  const infer=async(_,req)=>{
   assert(JSON.stringify(req.input).length<12000);
   assert.equal(JSON.parse(req.input[1].content).data.activeEntries.length,2);
   return {output:[{content:[{type:'output_text',text:JSON.stringify({reply:'',intent_json:JSON.stringify({type:'record_pass_through'})})}]}]};
  };
  const review=await planReply({db,owner,channel:'voice',voiceSession:session,message:heard,infer});
  assert.equal(review.intent,null);assert.match(review.reply,/Did you pass/);
  assert(review.pendingPair);
  const pending={...session,pendingPair:review.pendingPair};
  for(const patch of [{interrupted:true},{pendingPair:{...review.pendingPair,version:version-1}}]){
   assert(!reviewSpeech({small:{pair},message:'Yes.',intent:null,session:{...pending,...patch},version}).intent);
  }
  const plan=await planReply({db,owner,channel:'voice',voiceSession:pending,message:'Yes.',infer});
  assert(simpleReceipt(plan.intent));assert.equal(plan.intent.entries.length,2);
  await db.exec("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','m','voice:s:2','voice','inbound','Yes.')");
  await commitReply({db,ledger,owner,messageId:'m',key:'reply:voice:s:2',channel:'voice',...plan});
  assert.equal((await db.query("SELECT * FROM transaction_annotations WHERE purpose='pass_through'")).rows.length,2);
  assert.equal((await db.query("SELECT state FROM jobs WHERE kind='event_call'")).rows[0].state,'running');
  assert.equal((await db.query("SELECT state FROM jobs WHERE kind='event_text'")).rows[0].state,'cancelled');
  assert.equal(await recoverVoiceReceipts(db,'owner'),0);
  const result=await deliverOne(db,{send:async()=>{throw Error('peer_left')}},{enabled:true,channels:['voice'],key:'ack:voice:s:2'});
  assert(result.uncertain);
  await db.exec("UPDATE call_sessions SET state='ended'");
  assert.equal(await recoverVoiceReceipts(db,'owner'),1);assert.equal(await recoverVoiceReceipts(db,'owner'),0);
  assert.equal((await db.query("SELECT * FROM outbox WHERE key LIKE 'operational:voice-receipt:%'")).rows.length,1);
  await ledger.finish(job);
  assert.equal((await db.query("SELECT state FROM jobs WHERE kind='event_call'")).rows[0].state,'done');
 }finally{await f.db.close();}
});
test('Pending payment can alert, rejects settled wording and carries confirmed notes to the posted bank ID',async()=>{
 const f=await fixture([]);try{
  const p={...payment('temp'),pending:true};
  const sync=async(added,removed,nextCursor)=>f.ledger.sync('owner','item',{sync:async()=>({added,modified:[],removed,nextCursor,hasMore:false}),lastProviderUpdate:async()=>new Date().toISOString()},now);
  const transactions=await sync([p],[],'one');
  assert.deepEqual(await queuePaymentAlerts({...f,transactions,owner:'owner'}),{events:1,jobs:2});
  const owner=(await f.db.query('SELECT * FROM owners')).rows[0];
  const alertScope={eventId:'payment-review:temp',questionId:'alert:temp',transactionId:'temp'};
  const plan=word=>planReply({...f,owner,alertScope,message:'Write the scoped alert',conversationPhase:'event_text',infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['Could you check the '+word+' {{alert.amount}} at {{alert.merchant}} on {{alert.date}}?'],intent_json:null,question_id:alertScope.questionId})}]}]})});
  assert.match((await plan('pending')).reply,/pending/);
  await assert.rejects(plan('posted'),/invalid_alert_question_binding/);
  await f.ledger.applyIntent({owner:'owner',messageId:'source',providerKey:'source',content:'I expect to get paid back.',expectedVersion:Number(owner.version),channel:'text',intent:{type:'annotate_transaction',transactionId:'temp',purpose:'spending',note:'Reimbursement expected'}});
  await sync([{...payment('final'),pendingId:'temp',amountCents:32000}],['temp'],'two');
  assert.equal((await f.db.query("SELECT purpose FROM transaction_annotations WHERE transaction_id='final'")).rows[0].purpose,'spending');
  assert.equal((await f.db.query("SELECT definition FROM rules WHERE id='transaction-note:final'")).rows[0].definition.note,'Reimbursement expected');
  assert.equal((await f.db.query("SELECT count(*) FROM jobs WHERE state='queued'")).rows[0].count,0);
 }finally{await f.db.close();}
});

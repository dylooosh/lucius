import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {advanceReminderGate} from '../packages/reminder-launch-gate.mjs';import {queueReminderDelivery} from '../packages/reminders.mjs';import {Ledger} from '../packages/ledger.mjs';import {applyAutomaticLaunch} from '../packages/launch-coordinator.mjs';
const policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']};
test('Final reminder acceptance runs after financial launch, crosses worker processes, verifies actual receipt and cancellation, then enables reminders',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('owner')");
  const config={alertPolicy:policy,launchCoordinator:{ownerApproved:true,authorizationId:'synthetic',finalReminderAcceptance:true}};
  const planner=async({message})=>{
   if(message.includes('cancel only reminder'))return {intent:{type:'cancel_reminder',reminderId:/cancel only reminder ([^,]+)/.exec(message)[1]}};
   return {intent:{type:'create_reminder',text:/with this text: (.+) The time/.exec(message)[1],dueAt:/exactly (\S+)/.exec(message)[1],timeConfirmed:true}};
  };
  const advance=async(now,workerId)=>advanceReminderGate({db,config,owner:(await db.query('SELECT * FROM owners')).rows[0],planner,now,workerId});
  assert.equal((await advance('2028-11-20T20:00:00Z','creator')).advanced,true);
  assert.equal((await advance('2028-11-20T20:00:10Z','second-worker')).advanced,true);
  assert.equal((await advance('2028-11-20T20:00:20Z','third-worker')).advanced,true);
  const ledger=new Ledger(db),job=await ledger.lease('2028-11-20T20:03:00Z','2028-11-20T20:04:00Z',{kinds:['reminder']});
  await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T20:03:00Z',workerId:'delivery-worker'});
  assert.equal((await advance('2028-11-20T20:11:00Z','later-worker')).held,'acceptance_evidence_pending');
  await db.query("UPDATE outbox SET state='sent',provider_id='synthetic-provider'");
  await db.query("INSERT INTO message_delivery(owner_id,provider_id,stage,delivered_at) VALUES('owner','synthetic-provider','delivered','2028-11-20T20:03Z')");
  assert.equal((await advance('2028-11-20T20:11:00Z','later-worker')).passed,true);
  const owner=(await db.query('SELECT * FROM owners')).rows[0];assert.equal(owner.settings.remindersEnabled,true);
  assert.equal((await db.query("SELECT count(*) FROM jobs WHERE kind='reminder' AND state='cancelled'")).rows[0].count,1);
  const effective=applyAutomaticLaunch(config,{authorizationId:'synthetic',activatedAt:'2028-11-20T19:00Z'},owner.settings.reminderAcceptance);assert.equal(effective.remindersEnabled,true);
 }finally{await db.close();}
});
import {planReply} from '../packages/conversation.mjs';
test('Action-only reminder plans commit without invented filler prose; empty non-action replies still fail',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0];
  const intent={type:'create_reminder',text:'Synthetic reminder',dueAt:'2028-11-20T20:02:00Z',timeConfirmed:true};
  const infer=action=>async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:[],question_ids:[],intent_json:action?JSON.stringify(intent):null})}]}]});
  const plan=await planReply({db,owner,message:'Synthetic reminder request',infer:infer(true)});assert.deepEqual(plan.bubbles,[]);assert.equal(plan.intent.type,'create_reminder');
  await assert.rejects(planReply({db,owner,message:'Synthetic empty reply',infer:infer(false)}),/empty_reply/);
 }finally{await db.close();}
});

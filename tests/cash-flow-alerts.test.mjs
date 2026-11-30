import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {queueCashFlowAlerts,recheckCashFlowAction} from '../packages/cash-flow-alerts.mjs';import {Ledger} from '../packages/ledger.mjs';import {persistAlertText,checkAlertTextDelivery,claimAlertCall} from '../packages/alert-dispatch.mjs';
const now='2026-11-20T20:00:00Z',policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-11-01T00:00Z',callCap:2,callCooldownMs:60000};
const forecast={certain:true,accountId:'checking',label:'Synthetic checking',lowestCents:-30000,lowestDate:'2026-11-20',availableCents:20000,through:'2026-11-21',basis:'cached_available_balance',timeline:[{id:'payment',date:'2026-11-20',deltaCents:-40000}]};
async function fixture(){const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner')");return db;}
const owner=async db=>(await db.query('SELECT * FROM owners')).rows[0];
test('Only confirmed account-specific shortfalls create shared durable alerts, not synthetic purchases; acknowledgement cancels both channels',async()=>{
 const db=await fixture();try{
  const queue=async forecasts=>queueCashFlowAlerts({db,owner:await owner(db),forecasts,policy,sourceFresh:true,now});
  assert.deepEqual(await queue([{...forecast,certain:false}]),{events:0,jobs:0});assert.deepEqual(await queue([forecast]),{events:1,jobs:2});assert.deepEqual(await queue([forecast]),{events:0,jobs:0});
  assert.equal((await db.query('SELECT count(*) FROM transactions')).rows[0].count,0);
  const jobs=(await db.query('SELECT * FROM jobs')).rows;assert.equal(jobs[0].question_id,jobs[1].question_id);
  await new Ledger(db).applyIntent({owner:'owner',messageId:'ack',providerKey:'ack',channel:'text',content:'I am aware',expectedVersion:Number((await owner(db)).version),intent:{type:'acknowledge_event',eventId:jobs[0].payload.eventId}});
  assert.equal((await db.query("SELECT count(*) FROM jobs WHERE state='cancelled'")).rows[0].count,2);assert.deepEqual(await queue([forecast]),{events:0,jobs:0});
 }finally{await db.close();}
});
test('A changed unsent forecast is redrafted, a resolved shortfall cancels it, and calls use the shared cap',async()=>{
 const db=await fixture();try{
  const queue=async f=>queueCashFlowAlerts({db,owner:await owner(db),forecasts:[f],policy,sourceFresh:true,now});
  await queue(forecast);const ledger=new Ledger(db),job=await ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_text']});
  await persistAlertText(db,{owner:await owner(db),job,plan:{bubbles:['Synthetic forecast'],intent:null},policy,transactions:[],forecasts:[forecast],sourceFresh:true,now});
  const revised={...forecast,lowestCents:-31000};await queue(revised);
  const next=await ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_text']});assert.equal(next.id,job.id);
  await persistAlertText(db,{owner:await owner(db),job:next,plan:{bubbles:['Revised synthetic forecast'],intent:null},policy,transactions:[],forecasts:[revised],sourceFresh:true,now});
  const row=(await db.query('SELECT * FROM outbox')).rows[0];assert.equal(row.state,'queued');assert.deepEqual(row.payload.bubbles,['Revised synthetic forecast']);
  const guard=await checkAlertTextDelivery(db,{row,owner:await owner(db),policy,transactions:[],forecasts:[{...revised,certain:false}],sourceFresh:true,now});assert.equal(guard.reason,'current_source_unavailable');assert.equal(guard.cancel,false);
  const call=await ledger.lease(now,'2026-11-20T21:00Z',{kinds:['event_call']});assert.equal((await claimAlertCall(db,{owner:await owner(db),job:call,policy,transactions:[],forecasts:[revised],sourceFresh:true,liveCalls:true,now})).allowed,true);
  await queue({...revised,lowestCents:5000});assert.equal((await db.query('SELECT state FROM outbox')).rows[0].state,'cancelled');
 }finally{await db.close();}
});
test('Projection warnings stay conditional and respect quiet hours, opt-out, caps, and changes of deadline',()=>{
 const args={event:{status:'open',evidence:{accountId:'checking',lowestDate:forecast.lowestDate}},question:{state:'open'},policy,forecast,sourceFresh:true,now,callsToday:0,callCap:2,callCooldownMs:60000};
 assert.equal(recheckCashFlowAction(args).call,true);assert.equal(recheckCashFlowAction({...args,callsOptOut:true}).call,false);assert.equal(recheckCashFlowAction({...args,callsToday:2}).call,false);
 assert.equal(recheckCashFlowAction({...args,now:'2026-11-20T08:00Z'}).reason,'quiet_hours');
 assert.equal(recheckCashFlowAction({...args,forecast:{...forecast,lowestDate:'2026-11-21'}}).allowed,false);
 assert.equal(recheckCashFlowAction({...args,forecast:{...forecast,certain:false}}).allowed,false);
});
import {buildFinancialContext,planReply} from '../packages/conversation.mjs';import {localDate} from '../packages/finance.mjs';
test('The GPT alert contract binds a projection to the account and dated shortfall, never a purchase',async()=>{
 const db=await fixture();try{
  await db.exec(await readFile(new URL('../migrations/002_liabilities.sql',import.meta.url),'utf8'));
  const instant=new Date().toISOString(),date=localDate(instant);
  await db.query("UPDATE owners SET settings=$1",[{spendingBudgetCents:100000,accountCoverageConfirmed:true,cashFlowCoverage:{confirmed:true,accountIds:['checking'],from:date,through:date,confirmedAt:instant,sourceMessage:'synthetic-confirmation'}}]);
  await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now())");
  await db.query("INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','checking','item','Synthetic checking',$1)",[{type:'depository',subtype:'checking',providerPresent:true}]);
  await db.query("INSERT INTO balance_snapshots(owner_id,id,data) VALUES('owner','basis',$1)",[{accountId:'checking',availableCents:10000,currency:'USD',observedAt:instant,providerUpdatedAt:instant}]);
  await db.query("INSERT INTO obligations(owner_id,id,data) VALUES('owner','payment',$1)",[{accountId:'checking',date,amountCents:40000,confirmed:true,confirmedAt:instant,sourceMessage:'synthetic-confirmation',includedInBalance:false,balanceSnapshotId:'basis'}]);
  let current=await owner(db),financial=await buildFinancialContext({db,owner:current});
  await queueCashFlowAlerts({db,owner:current,forecasts:financial.context.cashFlow.accounts,policy,sourceFresh:true,now:instant});current=await owner(db);
  const event=(await db.query("SELECT id FROM events WHERE evidence->>'kind'='cash_flow_shortfall'")).rows[0],question=(await db.query('SELECT id FROM questions WHERE event_id=$1',[event.id])).rows[0];let packet;
  const infer=async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['The confirmed schedule projects a {{alert.shortfall}} shortfall in {{alert.account}} on {{alert.date}}. Does the schedule need a correction?'],question_id:question.id,intent_json:null})}]}]};};
  const plan=await planReply({db,owner:current,message:'Synthetic conditional warning',alertScope:{eventId:event.id,questionId:question.id,cashFlowAccountId:'checking'},infer});
  assert.ok(plan.reply.includes('$300.00'));assert.equal(packet.data.activeAlert.kind,'cash_flow_shortfall');assert.equal(packet.data.activeAlert.transactionId,undefined);assert.equal(packet.data.activeAlert.forecast.lowestCents,-30000);
 }finally{await db.close();}
});

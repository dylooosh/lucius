import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {ownerRequestedHangup,peerMonitor} from '../packages/voice-policy.mjs';
import {excludedMonths,muted,evening} from '../packages/contact-policy.mjs';
import {materialReportChange,scheduleCorrections} from '../packages/reports.mjs';
import {matchOwnedTransfers} from '../packages/transfers.mjs';
import {activityFingerprint} from '../packages/daily-check-in.mjs';
import {position,changeSince,localParagraphs} from '../packages/position.mjs';
import {combineBacklog,usageSummary,guardBackground} from '../packages/operations.mjs';
import {Ledger} from '../packages/ledger.mjs';
import {deliverOne} from '../packages/delivery.mjs';
test('terminal farewells, continuation and media progress independent of silence',()=>{
 for(const t of ['Thank you. Goodbye.','All right, Luca, see you later.'])assert(ownerRequestedHangup(t));
 for(const t of ['Thanks','Thanks, one more thing','Do not hang up. Goodbye.','He said “goodbye.”','Goodbye. Wait.'])assert(!ownerRequestedHangup(t));
 const start=Date.now(),monitor=peerMonitor(),broken=peerMonitor();
 assert.equal(monitor({recognitionStatus:'uncertain'}),'clarify');
 assert.equal(monitor({recognitionStatus:'uncertain'}),'listen');
 for(let i=1;i<40;i++){
  assert.equal(monitor({peer:true,rx:i},start+i*15000),'listen');
  if(i>13)assert.equal(broken({peer:true,rx:1},start+i*15000),'ended');
  else broken({peer:true,rx:1},start+i*15000);
 }
 assert.equal(monitor({peer:false}),'ended');
});
test('one unique reciprocal pair can override a weak category, ambiguity cannot',()=>{
 const accounts=['First Checking','Other Checking'].map((label,id)=>({id,label:label+' ...0000',item_id:'bank',coverage:{type:'depository'}}));
 const rows=accounts.map((a,i)=>({id:'t'+i,accountId:i,date:'2030-02-04',amountCents:i?-12345:12345,currency:'USD',merchant:i?'ONLINE TRANSFER FROM TEST FIRST CHECKING REF':'ONLINE TRANSFER TO TEST OTHER CHECKING REF',raw:{personal_finance_category:{detailed:'TRANSFER_ACCOUNT_TRANSFER',confidence_level:i?'LOW':'HIGH'}}}));
 assert.deepEqual(matchOwnedTransfers(rows,accounts),{t0:'internal_transfer',t1:'internal_transfer'});
 assert.deepEqual(matchOwnedTransfers([...rows,{...rows[1],id:'more'}],accounts),{});
 assert.deepEqual(matchOwnedTransfers(rows,accounts,{excludedIds:['t0']}),{});
});
test('split loan, pending-inclusive pacing and known credit delta',()=>{
 const facts={date:'2030-01-13',window:{day:13,days:31,start:'2030-01-01',end:'2030-02-01'},transactionIds:['c'],spentCents:88000,budgetCents:200000,expectedCents:83871,pendingCents:4000};
 const rows=[32000,-30000,-2000].map((amountCents,i)=>({date:facts.date,currency:'USD',amountCents,kind:'car_payment',accountId:i?'loan':'depository'}));
 const p=position(facts,rows,['loan','depository'].map(id=>({id,coverage:{type:id}})));
 assert.equal(p.refs['car.applied'],'$320.00');assert.equal(p.carPairs[0].loanEntries,2);
 assert.equal(p.refs['includingPending.gap'],'$81.29 above pace');assert.equal(p.refs['includingPending.used'],'46.0%');
 assert.equal(changeSince(facts,{...facts,spentCents:89000,postedActivityFingerprint:activityFingerprint([],{transactionIds:[]}),transactionIds:[]},[{id:'c',amountCents:-1000,kind:'refund'}])['known.addedCredits'],'$10.00');
 assert.equal(materialReportChange(facts,{...facts,complete:true},100),false);
 assert.deepEqual(localParagraphs(['At {{budget}}. That’s {{consumed}}.']),['At {{budget}}.','That’s {{consumed}}.']);
});
test('muted periods skip even the refresh, related usage backlog is processed before routine work',async()=>{
 const db=new PGlite();
 try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO finance_snapshots VALUES('o','s','month-end:2030-03',1,'{}',now())");
  const d={scope:'communication',action:'owner_guideline',text:'Do not bring up March 2030 unless asked.'};
  assert(muted(excludedMonths([{definition:d}]),'March 5, 2030'));
  assert.equal(evening('2030-04-01T15:00Z'),'2030-04-02T02:00:00.000Z');
  await db.query("INSERT INTO rules VALUES('o','r',1,$1,current_date,null)",[d]);
  const ledger=new Ledger(db);
  await scheduleCorrections({db,ledger,owner:'o',enabled:true,thresholdCents:1,now:'2030-04-01T15:00Z',factsForDate:()=>assert.fail()});
  for(const [i,text] of ['Why the usage limit?','How many tokens?','What usage limit?','Save a reminder'].entries()){
   await db.query("INSERT INTO messages VALUES('o',$1,$1,'text','inbound',$2,now())",[String(i),text]);
   await ledger.enqueue('o','job'+i,'inbound_text',{messageId:String(i)},new Date());
  }
  await combineBacklog(db,'o');await combineBacklog(db,'o');
  assert.equal((await db.query("SELECT * FROM jobs WHERE state='queued'")).rows.length,2);
  await guardBackground(db,'o','daily');assert.equal((await usageSummary(db,'o')).generations.length,0);
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('o','r','reply:test','text',$1)",[{bubbles:['$5.00 and $5.05']}]);
  await deliverOne(db,{send:async({payload})=>{assert.equal(payload.bubbles[0],'$5 and $5.05');return{id:'p'};}},{enabled:true,keyPatterns:['operational:%','reply:%']});
  assert.equal((await db.query("SELECT state FROM outbox")).rows[0].state,'sent');
 }finally{await db.close();}
});
test('a communication preference and a clear debit commit together, ambiguous credits stay untouched',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO plaid_items(owner_id,id) VALUES('o','i')");
  for(const [id,amountCents] of [['purchase',2100],['credit',-500]])await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('o','i',$1,$2)",[id,{id,amountCents,date:'2030-04-04',merchant:'Shop'}]);
  const intent={type:'annotate_transactions',entries:[{transactionId:'purchase',purpose:'spending'}],guideline:{type:'save_owner_guideline',scope:'communication',ruleId:null,confirmed:true,text:'Do not bring up March 2030 unless requested.',title:'Review scope'}};
  const result=await new Ledger(db).applyIntent({owner:'o',expectedVersion:0,providerKey:'m',messageId:'m',channel:'text',content:'Skip March. The purchase is personal.',intent});
  assert(result.saved);assert.equal((await db.query('SELECT * FROM rules')).rows.length,1);
  assert.deepEqual((await db.query('SELECT transaction_id FROM transaction_annotations')).rows,[{transaction_id:'purchase'}]);
 }finally{await db.close();}
});
test('postponements cannot refresh an overdue call indefinitely',async()=>{
 const {rescheduleAlert}=await import('../packages/alert-dispatch.mjs');
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO jobs(owner_id,id,key,kind,state,lease_token,payload,due_at) VALUES('o','call','call','event_call','running','l','{}','2030-04-01T16:00Z')");
  const get=async()=>(await db.query('SELECT * FROM jobs')).rows[0];
  await rescheduleAlert(db,await get(),{reason:'current_source_unavailable'},'2030-04-01T16:00Z');
  assert.equal((await get()).state,'queued');
  await db.exec("UPDATE jobs SET state='running',lease_token='new'");
  await rescheduleAlert(db,await get(),{reason:'current_source_unavailable'},'2030-04-01T16:55Z');
  assert.equal((await get()).payload.heldReason,'expired_call_window');
 }finally{await db.close();}
});

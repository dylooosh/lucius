import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {checkFollowCall,tickFollowups,applyReview,callWindow,afternoon,nextDay,followGuard,finishFollowCall} from '../packages/followups.mjs';
import {deliverOne} from '../packages/delivery.mjs';
const policy={enabled:true,callCap:3,callCooldownMs:3600000,textThresholdCents:10500,callThresholdCents:20500,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']};
const now=new Date('2027-03-14T22:00:00Z');
test('Pacific next afternoon spans DST and shares quiet time, cooldown, work pause and daily cap',()=>{
 assert.equal(nextDay('2027-03-14T07:55Z'),'2027-03-14');
 assert(afternoon(now));assert(!afternoon(new Date(+now-1)));
 const args={now:now.toISOString(),settings:{},policy,reservations:[]};
 assert(callWindow(args));assert(!callWindow({...args,settings:{callsPausedDate:'2027-03-14'}}));
 assert(!callWindow({...args,now:'2027-03-14T12:45Z'}));
 const reservation={localDate:'2027-03-14',reservedAt:'2027-03-14T21:00Z'};
 assert(callWindow({...args,reservations:[reservation]}));
 assert(!callWindow({...args,reservations:Array(3).fill(reservation)}));
 assert(!callWindow({...args,reservations:[{...reservation,reservedAt:'2027-03-14T21:01Z'}]}));
});
test('partial answer, unrelated text, postponement, mandatory purchase and exact quotes',()=>{
 const items=['A','B','C'].map(wording=>({wording,stage:'sent',due_day:'2027-03-14'}));items[2].question_id='purpose:c';
 const messages=[{direction:'inbound',content:'A yes, B next week',created_at:now},{direction:'outbound',channel:'text',attention:{kind:'question',route:'EXAMPLE'},content:'Which project?',created_at:now}];
 applyReview(items,messages,{updates:[{index:0,status:'answered'},{index:1,status:'deferred',untilDay:'2027-03-21'},{index:2,status:'irrelevant'}],newQuestions:[{message:1,quote:'Which project?'},{message:1,quote:'Invented?'},{message:0,quote:'A yes'}]},now);
 assert.equal(items.length,4);assert.equal(items[0].stage,'closed');assert.equal(items[1].due_day,'2027-03-21');assert.equal(items[2].stage,'sent');assert.equal(items[2].due_day,'2027-03-14');
});
test('real outbox, partial delivery holds calls, confirmed delivery anchors call, one retry and late reply blocks dial',async()=>{
 const db=new PGlite();
 try{
 const migrate=async f=>db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
 await migrate('001_core');await migrate('003_delivery_status');
 await db.exec("CREATE ROLE lucius; INSERT INTO owners(id) VALUES('o'); INSERT INTO questions(owner_id,id,text,state) VALUES('o','purpose:one','Can you identify this deposit?','open')");
 await migrate('005_followups');
 const tick=()=>tickFollowups({db,owner:{id:'o'},now,config:{liveReplies:true,liveCalls:true,alertPolicy:policy},infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({opening:'Afternoon, a quick question.',updates:[],newQuestions:[]})}]}]})});
 const rows=async sql=>(await db.query(sql)).rows;
 await tick();await db.exec("UPDATE followups SET stage='waiting',due_day='2027-03-14'");await tick();
 let n=0;assert.deepEqual(await deliverOne(db,{send:async()=>({id:'p'+(++n)})},{enabled:true,beforeSend:r=>followGuard(db,'o',r.payload.follow,now)}),{sent:true});
 await db.exec("INSERT INTO message_delivery(owner_id,provider_id,stage,delivered_at) VALUES('o','p1','delivered','2027-03-14 22:00Z')");await tick();
 assert.equal((await rows('select * from jobs')).length,0);
 await db.exec("INSERT INTO message_delivery(owner_id,provider_id,stage,read_at) VALUES('o','p2','read','2027-03-14 22:02Z')");await tick();await tick();
 const jobs=await rows('select * from jobs');assert.equal(jobs.length,1);assert.equal(jobs[0].due_at.toISOString(),'2027-03-15T00:02:00.000Z');
 await finishFollowCall(db,'o',jobs[0],true);await finishFollowCall(db,'o',jobs[0],true);
 const retry=(await rows("select * from jobs where key like 'follow-retry:%'"))[0];assert(retry.payload.follow.retry);
 await db.exec("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('o','new','linq:new','text','inbound','How was my week?')");
 assert.equal((await followGuard(db,'o',retry.payload.follow,now,'sent')).allowed,false);
 await finishFollowCall(db,'o',retry,true);assert.equal((await rows('select * from jobs')).length,2);
 }finally{await db.close();}
});
test('payment wording can vary while its underlying amount, merchant and date stay fixed',async()=>{
 const {phrase}=await import('../packages/followups.mjs');
 const item={question_id:'purpose:fixture',wording:'What was the $18.75 Example on 2026-12-02 for?'};
 const render=template=>phrase(item,0,{phrasing:[{index:0,template}]});
 assert.equal(render('What did {{payment}} cover?'),'What did $18.75 Example on 2026-12-02 cover?');
 assert.equal(render('Was {{payment}} $5?'),item.wording);
});
test('busy calls block before inference, cancellation cannot redraft, and invalid generations stop at two',async()=>{
 const db=new PGlite();
 try{
  for(const f of ['001_core','003_delivery_status','005_followups'])await db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO questions(owner_id,id,text,state) VALUES('o','purpose:x','What was this for?','open')");
  let calls=0,bad=false;
  const tick=()=>tickFollowups({db,owner:{id:'o'},now,config:{liveReplies:true,liveCalls:true,alertPolicy:policy},infer:async()=>{
   calls++;if(bad)throw Error('unavailable');
   return {output:[{content:[{type:'output_text',text:JSON.stringify({opening:'Hello.',updates:[],newQuestions:[]})}]}]};
  }});
  await tick();
  await db.exec("UPDATE followups SET due_day='2027-03-14'; INSERT INTO jobs(owner_id,id,key,kind,state,payload,due_at,lease_until) VALUES('o','j','j','requested_call','running','{}',now(),now()+interval '2 minutes')");
  for(let i=0;i<5;i++)await tick();
  assert.equal(calls,0);
  await db.exec("UPDATE jobs SET state='done'");await tick();assert.equal(calls,1);
  await db.exec("UPDATE outbox SET state='cancelled'");
  for(let i=0;i<20;i++)await tick();
  assert.equal(calls,1);
  await db.exec("DELETE FROM outbox;DELETE FROM audit_log");bad=true;
  for(let i=0;i<5;i++){
   await db.exec("UPDATE followup_cursor SET retry_after=NULL");
   if(i<2)await assert.rejects(tick(),/unavailable/);else await tick();
  }
  assert.equal(calls,3);
 }finally{await db.close();}
});
test('a busy call does not block review of a late answer, even across a restart',async()=>{
 const db=new PGlite();
 try{
  for(const f of ['001_core','003_delivery_status','005_followups'])await db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO followup_cursor(owner_id,through_at) VALUES('o',now()-interval '1 hour'); INSERT INTO messages VALUES('o','m','m','voice','inbound','Yes',now()-interval '10 minutes'); INSERT INTO jobs(owner_id,id,key,kind,state,payload,due_at,lease_until) VALUES('o','j','j','requested_call','running','{}',now(),now()+interval '10 minutes'); INSERT INTO followups(owner_id,id,wording,stage,due_day,attention) VALUES('o','i','Is that right?','waiting','2027-03-10',jsonb_build_object('kind','question','route','EXAMPLE'))");
  let reviews=0;
  for(let i=0;i<2;i++)await tickFollowups({db,owner:{id:'o'},now,config:{liveReplies:true,alertPolicy:policy},infer:async()=>{reviews++;return {output:[{content:[{type:'output_text',text:JSON.stringify({updates:[{index:0,status:'answered'}],newQuestions:[],opening:'Hello.'})}]}]};}});
  assert.equal(reviews,1);assert.equal((await db.query('SELECT stage FROM followups')).rows[0].stage,'closed');
  assert.equal((await db.query('SELECT * FROM outbox')).rows.length,0);
 }finally{await db.close();}
});
test('unrelated activity cannot postpone every unasked purchase indefinitely',()=>{
 const items=['initial','waiting'].map(stage=>({stage,question_id:'purpose:'+stage,due_day:'2027-03-14'}));
 applyReview(items,[{direction:'inbound',content:'How are we doing?',created_at:now}],{updates:[],newQuestions:[]},now);
 assert.deepEqual(items.map(i=>i.due_day),['2027-03-14','2027-03-14']);
 applyReview(items,[{direction:'inbound',content:'Ask tomorrow',created_at:now}],{updates:[{index:0,status:'deferred',untilDay:'2027-03-15'}],newQuestions:[]},now);
 assert.equal(items[0].due_day,'2027-03-15');
});
test('one bubble anchors one call, unrelated conversation and partial resolution leave only the verified outstanding item',async()=>{
 const db=new PGlite(),owner={id:'o',settings:{}};
 try{
 for(const f of ['001_core','003_delivery_status','005_followups'])await db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO questions(owner_id,id,text,state) VALUES('o','alert:a','Did you initiate the $175.00 transfer between your accounts dated 2027-03-10?','open'),('o','purpose:b','What was the $27 purchase for?','open')");
 const tick=()=>tickFollowups({db,owner,now,config:{liveReplies:true,liveCalls:true,alertPolicy:policy},infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({opening:'Afternoon.',updates:[],newQuestions:[],phrasing:[{index:0,template:'Did you make the {{payment}}?'}]})}]}]})});
 await tick();await db.exec("UPDATE followups SET stage='waiting',due_day='2027-03-14'");await tick();
 let n=0;
 await deliverOne(db,{send:async()=>({id:'p'+(++n)})},{enabled:true,beforeSend:r=>followGuard(db,'o',r.payload.follow,now)});
 assert.equal(n,1);
 await db.exec("INSERT INTO message_delivery(owner_id,provider_id,stage,delivered_at) VALUES('o','p1','delivered','2027-03-14 22:00Z'); UPDATE questions SET state='answered' WHERE id='purpose:b';INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('o','new','linq:new','text','inbound','How was my week?'); UPDATE followup_cursor SET through_at=now()-interval '10 minutes'");
 await new Promise(r=>setTimeout(r,5));await tick();await tick();
 const jobs=(await db.query('select * from jobs')).rows;
 assert.equal(jobs.length,1);const job=jobs[0];
 assert.equal(job.due_at.toISOString(),'2027-03-15T00:00:00.000Z');
 const check=()=>checkFollowCall(db,{owner,job,policy,now:job.due_at.toISOString(),sourceFresh:false,liveCalls:true});
 const result=await check();assert.deepEqual(result.followIds,['alert:a']);assert.match(result.followQuestions[0],/\$175 transfer between your accounts on Mar 10/);
 owner.settings.callsPausedDate='2027-03-14';assert.equal((await check()).reason,'work_pause_today');
 await db.exec("UPDATE jobs SET state='held',payload=payload||'{\"heldReason\":\"work_pause_today\"}'::jsonb");await tick();
 assert.deepEqual((await db.query("select stage,due_day::text as day from followups where id='alert:a'")).rows,[{stage:'waiting',day:'2027-03-15'}]);
 }finally{await db.close();}
});
test('personal conversation is never a follow-up source',()=>{
 const items=[];applyReview(items,['voice','text'].map(channel=>({channel,direction:'outbound',content:'How are you?',created_at:now})),{updates:[],newQuestions:[0,1].map(message=>({message,quote:'How are you?'}))},now);
 assert.deepEqual(items,[]);
});
test('a matched-size incoming credit can share one question with a payment while both remain open',async()=>{
 const db=new PGlite();
 try{
  for(const f of ['001_core','003_delivery_status','005_followups'])await db.exec(await readFile(new URL('../migrations/'+f+'.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('o'); INSERT INTO questions(owner_id,id,text,state) VALUES('o','alert:d','Was the $250 transfer on 2027-03-12 expected?','open'),('o','purpose:d','What was the $250 transfer on 2027-03-12 for?','open'),('o','purpose:c','What was the $250 credit from Example on 2027-03-11: income, a refund, or a transfer?','open')");
  await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('o','item')");
  for(const [id,amountCents] of [['d',25000],['c',-25000]])await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('o','item',$1,$2)",[id,{id,amountCents,date:'2027-03-12',currency:'USD'}]);
  const tick=()=>tickFollowups({db,owner:{id:'o'},config:{alertPolicy:policy,liveReplies:true,liveCalls:true},now,infer:async(_,req)=>{
   const data=JSON.parse(req.input[1].content);
   const index=data.items.findIndex(i=>i.possibleCredit);assert(index>=0);
   return {output:[{content:[{type:'output_text',text:JSON.stringify({opening:'Afternoon.',updates:[],newQuestions:[],phrasing:[{index,template:'Did you make the {{payment}}, and was it related to the {{credit}}?'}]})}]}]};
  }});
  await tick();await db.exec("UPDATE followups SET stage='waiting',due_day='2027-03-14'");await tick();
  const {payload}= (await db.query('select payload from outbox')).rows[0];
  assert.equal(payload.follow.count,2);assert.match(payload.bubbles.join(' '),/related to the \$250 credit/);
  assert.equal((await db.query("SELECT * FROM questions WHERE state='open'")).rows.length,3);
 }finally{await db.close();}
});
test('a batch has one introduction and direct questions',async()=>{
 const {phrase}=await import('../packages/followups.mjs');
 const item={question_id:'alert:x',wording:'Was the $125 deposit expected?'};
 const render=template=>phrase(item,0,{phrasing:[{index:0,template}]});
 assert.equal(render('Coming back to the {{payment}}, did you expect it?'),item.wording);
 assert.equal(render('Did you expect the {{payment}}?'),'Did you expect the $125 deposit?');
});

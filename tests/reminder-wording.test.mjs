import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{Ledger}from'../packages/ledger.mjs';import{queueReminderDelivery}from'../packages/reminders.mjs';import{generateReminderWording,validateReminderWording}from'../packages/reminder-wording.mjs';
const policy={textThresholdCents:10500,callThresholdCents:20500,thresholdComparison:'strictly_greater_than',excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false};
async function fixture(){const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id,settings) VALUES('owner','{}')");await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES('owner','reminder','reminder','reminder',$1,'2028-11-20T20:00:00Z')",[{text:'Find out why the Example Internet bill went up.',requestedAt:'2028-11-20T20:00:00Z'}]);const job=await new Ledger(db).lease('2028-11-20T20:00:00Z','2028-11-20T20:05:00Z',{kinds:['reminder']});return{db,job};}
test('A due reminder uses generated conversational wording, preserves its task and remains idempotent',async()=>{
 const{db,job}=await fixture();try{let calls=0;const render=async r=>{calls++;assert.equal(r.text,'Find out why the Example Internet bill went up.');return ['Hey, you wanted to look into why Example Internet raised your bill.'];};
 assert.equal((await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T20:00:00Z',render})).queued,true);
 assert.equal((await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T20:00:00Z',render})).held,'inactive_reminder');assert.equal(calls,1);
 const payload=(await db.query('SELECT payload FROM outbox')).rows[0].payload;assert.deepEqual(payload.bubbles,['Hey, you wanted to look into why Example Internet raised your bill.']);assert.equal(payload.wordingSource,'generated');assert.equal((await db.query('SELECT state FROM jobs')).rows[0].state,'done');
 }finally{await db.close();}
});
test('A model outage or unsafe output still delivers the saved task without a canned prefix',async()=>{
 for(const render of [async()=>{throw Error('quota');},async()=>['I paid your bill.'],async()=>[]]){const{db,job}=await fixture();try{await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T20:00:00Z',render});const p=(await db.query('SELECT payload FROM outbox')).rows[0].payload;assert.equal(p.wordingSource,'owner_text');assert.deepEqual(p.bubbles,['Find out why the Example Internet bill went up.']);}finally{await db.close();}}
});
test('Cancellation during generation prevents delivery, and quiet hours avoid model calls',async()=>{
 let{db,job}=await fixture();try{const r=await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T20:00:00Z',render:async()=>{await db.query("UPDATE jobs SET state='cancelled' WHERE id='reminder'");return ['Hey, you wanted to look into the Example Internet bill.'];}});assert.equal(r.held,'inactive_reminder');assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,0);}finally{await db.close();}
 ({db,job}=await fixture());try{let calls=0;const r=await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T10:00:00Z',render:async()=>{calls++;return ['Hello'];}});assert.equal(r.held,'quiet_hours');assert.equal(calls,0);}finally{await db.close();}
});
test('Reminder wording rejects invented numbers, lost test labels, action claims and future promises',()=>{
 for(const bubbles of [['Reminder: Check it.'],['I updated your bill.'],['I will check it tomorrow.'],['Check the bill before 5.'],['Check the bill.']])assert.throws(()=>validateReminderWording(bubbles,'Check the bill for 20.'),/invalid_reminder_wording/);
 assert.throws(()=>validateReminderWording(['This is a test.'],'[reminder test] This is a test.'),/invalid_reminder_wording/);assert.deepEqual(validateReminderWording(['Hey, check the 20 charge.'],'Check the 20 charge.'),['Hey, check the 20 charge.']);
});
test('The small reminder generation packet includes saved preferences without the financial ledger or tools',async()=>{
 const{db}=await fixture();try{await db.query("INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES('owner','g',1,$1,'2028-11-20')",[{action:'owner_guideline',scope:'communication',title:'Tone',text:'Keep reminders conversational.'}]);let request;
 const bubbles=await generateReminderWording({db,owner:'owner',reminder:{text:'Review the Example Internet bill.'},infer:async(_a,r)=>{request=r;return{output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['Hey, you wanted to review the Example Internet bill.']})}]}]};}});
 const packet=JSON.parse(request.input[1].content);assert.equal(packet.ownerGuidelines[0].text,'Keep reminders conversational.');assert.equal(packet.facts,undefined);assert.equal(packet.transactions,undefined);assert.ok(request.input[0].content.includes('not a request to create one'));assert.equal(bubbles.length,1);
 }finally{await db.close();}
});

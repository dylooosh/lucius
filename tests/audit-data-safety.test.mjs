import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{snapshot}from'../packages/finance.mjs';import{validateReminder,queueReminderDelivery}from'../packages/reminders.mjs';import{Ledger}from'../packages/ledger.mjs';import{replyFacts,renderReply}from'../packages/reply-facts.mjs';import{dailyCheckIn,validateDailyCheckIn}from'../packages/daily-check-in.mjs';import{ensureQuestions}from'../packages/questions.mjs';
const policy={textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']};
test('Untrusted category names cannot corrupt aggregation through inherited object properties',()=>{
 const rows=['constructor','__proto__','toString'].map((category,i)=>({id:'fixture-'+i,category,amountCents:1000,date:'2026-11-20',kind:'spending',pending:false}));
 const facts=snapshot({transactions:rows,budgetCents:100000,date:'2026-11-20',coverage:[],watermark:'2026-11-01'});assert.equal(facts.spentCents,3000);
 for(const key of ['constructor','__proto__','toString'])assert.equal(Object.getOwnPropertyDescriptor(facts.categories,key)?.value,1000);
 assert.equal(Object.getPrototypeOf(facts.categories),Object.prototype);assert.equal(JSON.parse(JSON.stringify(facts.categories)).constructor,1000);
});
test('Invalid calendar dates and normalized end-of-day timestamps cannot create a reminder on a different day',()=>{
 for(const dueAt of ['2028-02-30T10:00:00Z','2028-04-31T10:00:00Z','2028-03-01T24:00:00Z'])assert.throws(()=>validateReminder({text:'Fixture reminder',dueAt,timeConfirmed:true},'2027-01-01T00:00Z'),/invalid_reminder/);
 validateReminder({text:'Leap-day fixture',dueAt:'2028-02-29T10:00:00-08:00',timeConfirmed:true},'2027-01-01T00:00Z');
});
test('Reminder delivery applies the card privacy policy even to a pre-existing stored reminder',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");const ledger=new Ledger(db);
  await ledger.enqueue('owner','legacy-reminder','reminder',{text:'Check the card ending in 4242'},'2028-02-01T20:00Z');const job=await ledger.lease('2028-02-01T20:00Z','2028-02-01T21:00Z');await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-02-01T20:00Z'});
  const text=(await db.query('SELECT payload FROM outbox')).rows[0].payload.bubbles.join(' ');assert.doesNotMatch(text,/4242/);assert.match(text,/Check/);
 }finally{await db.close();}
});
test('Provisional check-ins can state their classified subtotal without pretending it is a final total or remaining budget',()=>{
 const facts={budgetCents:100000,budgetApplicable:true,spentCents:12345,complete:false};const refs=replyFacts({facts});assert.equal(renderReply('The classified posted subtotal is {{postedSubtotal}}; reconciliation is incomplete.',refs),'The classified posted subtotal is $123.45; reconciliation is incomplete.');assert.equal(refs.remaining,undefined);assert.equal(refs.spending,undefined);
 const contract=dailyCheckIn(facts);assert.throws(()=>validateDailyCheckIn(['Budget {{budget}}, still reconciling.'],contract),/missing_required_fact/);validateDailyCheckIn(['Known subtotal {{postedSubtotal}} against {{budget}}; the total is still provisional.'],contract);
});
test('History-inference preference suppresses obsolete requests for fixed paycheck and bill dates, preserving genuine classification questions',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");await ensureQuestions(db,'owner',[]);await ensureQuestions(db,'owner',[],{inferCashFlow:true});
  const rows=(await db.query("SELECT id,state FROM questions WHERE id IN ('onboarding:income','onboarding:obligations')")).rows;assert.equal(rows.length,2);assert.ok(rows.every(q=>q.state==='suppressed'));assert.equal((await db.query("SELECT state FROM questions WHERE id='onboarding:account-coverage'")).rows[0].state,'open');
 }finally{await db.close();}
});
import{materialReportChange}from'../packages/reports.mjs';
test('Category corrections remain detectable when category names match Object prototype names',()=>{
 const previous={complete:true,budgetCents:100000,spentCents:500,categories:JSON.parse('{"constructor":500}')},current={...previous,categories:JSON.parse('{"toString":500}')};assert.equal(materialReportChange(previous,current,100),true);
});

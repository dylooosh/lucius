import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {queuePaymentAlerts} from '../packages/alert-queue.mjs';import {Ledger} from '../packages/ledger.mjs';
test('An overnight payment review has one shared question, durable deferred actions and no duplicate jobs or reactivation after an answer',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner')");
  const policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-11-01T00:00Z'};
  const transactions=[{id:'synthetic',kind:'unclassified',amountCents:30000,date:'2026-11-20',firstSeen:'2026-11-20T08:00Z',pending:false,knownAtBaseline:false,merchant:'Synthetic merchant'}];
  const args={db,owner:'owner',transactions,policy,sourceFresh:true,now:'2026-11-20T08:00Z'};
  assert.deepEqual(await queuePaymentAlerts(args),{events:1,jobs:2});assert.deepEqual(await queuePaymentAlerts(args),{events:0,jobs:0});
  const jobs=(await db.query('SELECT kind,question_id,due_at FROM jobs ORDER BY kind')).rows;
  assert.equal(jobs.length,2);assert.equal(jobs[0].question_id,jobs[1].question_id);assert.equal(new Date(jobs[0].due_at).toISOString(),'2026-11-20T14:00:00.000Z');
  const owner=(await db.query('SELECT version FROM owners')).rows[0];
  await new Ledger(db).applyIntent({owner:'owner',messageId:'answer',providerKey:'synthetic-answer',channel:'text',content:'That was expected',expectedVersion:Number(owner.version),intent:{type:'answer_question',questionId:jobs[0].question_id,answer:'Expected'}});
  assert.equal((await db.query("SELECT count(*) FROM jobs WHERE state='cancelled'")).rows[0].count,2);
  assert.deepEqual(await queuePaymentAlerts(args),{events:0,jobs:0});
  assert.equal((await db.query('SELECT count(*) FROM events')).rows[0].count,1);
 }finally{await db.close();}
});
test('Pending review keeps one event, one question and the same jobs through a bank-linked tip adjustment',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner')");
  const policy={enabled:true,textThresholdCents:10500,callThresholdCents:20500,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-11-01T00:00Z'};
  const p={id:'p',accountId:'a',kind:'spending',amountCents:15428,date:'2026-11-20',firstSeen:'2026-11-20T18:00Z',pending:true,merchant:'Cafe'};
  const queue=transactions=>queuePaymentAlerts({db,owner:'owner',transactions,policy,sourceFresh:true,now:p.firstSeen});
  assert.deepEqual(await queue([p]),{events:1,jobs:1});
  assert.match((await db.query('select text from questions')).rows[0].text,/pending/);
  const posted=[{...p,removed:true,supersededBy:'f'},{...p,id:'f',pending:false,pendingId:'p',amountCents:17000}];
  assert.deepEqual(await queue(posted),{events:0,jobs:0});
  assert.equal((await db.query('select payload from jobs')).rows[0].payload.transactionId,'f');
  assert.doesNotMatch((await db.query('select text from questions')).rows[0].text,/pending/);
  await db.exec("update events set status='acknowledged';update questions set state='answered'");
  assert.deepEqual(await queue(posted),{events:0,jobs:0});
 }finally{await db.close();}
});

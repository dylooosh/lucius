import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {Ledger} from '../packages/ledger.mjs';import {validateReminder,queueReminderDelivery} from '../packages/reminders.mjs';
const policy={textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:1320,endMinute:360},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']};
test('A reminder survives a worker restart, respects quiet hours, delivers once and can be cancelled without another send',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{notificationPolicy:policy,remindersEnabled:true}]);
  const ledger=new Ledger(db);await ledger.applyIntent({owner:'owner',messageId:'create',providerKey:'create',channel:'text',content:'Remind me to take the bins out',expectedVersion:0,intent:{type:'create_reminder',text:'Take the bins out',dueAt:'2028-11-20T08:00:00Z',timeConfirmed:true}});
  const saved=(await db.query("SELECT * FROM jobs WHERE kind='reminder'")).rows[0];assert.equal(new Date(saved.due_at).toISOString(),'2028-11-20T14:00:00.000Z');
  const restarted=new Ledger(db),job=await restarted.lease('2028-11-20T14:00Z','2028-11-20T15:00Z',{kinds:['reminder']});
  assert.equal((await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T14:00Z'})).queued,true);
  assert.equal((await queueReminderDelivery(db,{owner:'owner',job,policy,now:'2028-11-20T14:00Z'})).held,'inactive_reminder');
  assert.equal((await db.query("SELECT count(*) FROM outbox WHERE key LIKE 'reminder:%'")).rows[0].count,1);
  await restarted.applyIntent({owner:'owner',messageId:'cancel',providerKey:'cancel',channel:'text',content:'Cancel that reminder',expectedVersion:1,intent:{type:'cancel_reminder',reminderId:saved.id}});
  assert.equal((await db.query("SELECT state FROM outbox WHERE key LIKE 'reminder:%'")).rows[0].state,'cancelled');
 }finally{await db.close();}
});
test('Ambiguous, unconfirmed and past reminder times are rejected',()=>{
 for(const patch of [{dueAt:'tomorrow'},{timeConfirmed:false},{dueAt:'2020-01-01T00:00:00Z'},{dueAt:'2028-01-01T10:00:00'}])assert.throws(()=>validateReminder({text:'Synthetic reminder',dueAt:'2028-01-01T10:00:00Z',timeConfirmed:true,...patch},'2026-11-29T20:00Z'),/invalid_reminder/);
});

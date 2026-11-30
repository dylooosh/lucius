import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {Ledger} from '../packages/ledger.mjs';import {ensureQuestions} from '../packages/questions.mjs';import {classifyTransaction} from '../packages/classification.mjs';
test('A note cannot turn an unreversed debit into a refund; a valid classification cancels stale calls atomically',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
 const tx={id:'debit',date:'2026-11-20',amountCents:5000,merchant:'Synthetic payment',pending:false};
 await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','debit',$1)",[tx]);
 await ensureQuestions(db,'owner',[classifyTransaction(tx)],{now:new Date('2026-11-29T20:00Z')});
 await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at) VALUES('owner','call','call','call','{}','purpose:debit',now())");
 const ledger=new Ledger(db),options={owner:'owner',messageId:'message',providerKey:'fixture',channel:'text',content:'It was refunded',expectedVersion:0};
 await assert.rejects(ledger.applyIntent({...options,intent:{type:'answer_question',questionId:'purpose:debit',answer:'Not sure'}}),/missing_classification_purpose/);
 await assert.rejects(ledger.applyIntent({...options,intent:{type:'annotate_transaction',transactionId:'debit',purpose:'refund'}}),/purpose_sign_mismatch/);
 assert.equal((await db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,0);
 await ledger.applyIntent({...options,content:'Groceries',intent:{type:'annotate_transaction',transactionId:'debit',purpose:'spending'}});
 assert.equal((await db.query("SELECT state FROM questions WHERE id='purpose:debit'")).rows[0].state,'answered');
 assert.equal((await db.query("SELECT state FROM jobs WHERE id='call'")).rows[0].state,'cancelled');
 }finally{await db.close();}
});
test('Multiple owner explanations commit together; a foreign, duplicate or sign-inconsistent entry rolls back the entire batch',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
  const rows=[{id:'first',date:'2026-11-20',amountCents:4500,merchant:'Fixture One',pending:false},{id:'second',date:'2026-11-21',amountCents:7500,merchant:'Fixture Two',pending:false}];
  for(const row of rows)await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item',$1,$2)",[row.id,row]);
  await ensureQuestions(db,'owner',rows.map(t=>classifyTransaction(t)),{now:new Date('2026-11-29T20:00Z')});
  const ledger=new Ledger(db),options={owner:'owner',messageId:'batch-message',providerKey:'fixture-batch',channel:'text',content:'First was groceries. Second was a gift.',expectedVersion:0},entry={transactionId:'first',purpose:'spending',category:'groceries'};
  for(const entries of [[entry,{transactionId:'foreign',purpose:'spending'}],[entry,{transactionId:'second',purpose:'refund'}],[entry,entry]]){
   await assert.rejects(ledger.applyIntent({...options,intent:{type:'annotate_transactions',entries}}));
   for(const table of ['transaction_annotations','messages','outbox','rules'])assert.equal((await db.query('SELECT count(*) FROM '+table)).rows[0].count,0);
  }
  const intent={type:'annotate_transactions',entries:[entry,{transactionId:'second',purpose:'spending',category:'gifts'}]};
  await ledger.applyIntent({...options,intent});
  assert.equal((await db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,2);assert.equal((await db.query("SELECT count(*) FROM questions WHERE id LIKE 'purpose:%' AND state='answered'")).rows[0].count,2);
  assert.deepEqual((await db.query("SELECT definition->>'category' AS category FROM rules ORDER BY id")).rows.map(r=>r.category),['groceries','gifts']);
  assert.equal((await ledger.applyIntent({...options,intent})).duplicate,true);assert.equal((await db.query('SELECT version FROM owners')).rows[0].version,1);
 }finally{await db.close();}
});

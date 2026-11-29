import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {ensureQuestions} from '../packages/questions.mjs';
import {classifyTransaction} from '../packages/classification.mjs';
test('Reclassified or removed purchases retire stale questions and cancel calls without inventing answers',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id) VALUES('owner')");
  const tx={id:'fixture',date:'2026-11-20',merchant:'Synthetic payment',amountCents:4000,pending:false};
  const now=new Date('2026-11-29T20:00:00Z');
  await ensureQuestions(db,'owner',[classifyTransaction({...tx,id:'credit',amountCents:-8000}),classifyTransaction({...tx,id:'zero',amountCents:0})],{now});
  assert.match((await db.query("SELECT text FROM questions WHERE id='purpose:credit'")).rows[0].text,/\$80\.00 credit/);
  assert.equal((await db.query("SELECT id FROM questions WHERE id='purpose:zero'")).rows.length,0);
  await ensureQuestions(db,'owner',[classifyTransaction(tx)],{now});
  await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at,state) VALUES('owner','job','call:fixture','call','{}','purpose:fixture',now(),'running')");
  await ensureQuestions(db,'owner',[classifyTransaction(tx,{confirmedPurposes:{fixture:'spending'}})],{now});
  let q=(await db.query("SELECT state,answer FROM questions WHERE id='purpose:fixture'")).rows[0];
  assert.equal(q.state,'suppressed');assert.equal(q.answer,null);
  assert.equal((await db.query("SELECT state FROM jobs WHERE id='job'")).rows[0].state,'cancelled');
  assert.equal((await db.query("SELECT status FROM events WHERE id='classification:fixture'")).rows[0].status,'resolved');
  await ensureQuestions(db,'owner',[classifyTransaction(tx)],{now});
  assert.equal((await db.query("SELECT state FROM questions WHERE id='purpose:fixture'")).rows[0].state,'open');
  assert.equal((await db.query("SELECT status FROM events WHERE id='classification:fixture'")).rows[0].status,'open');
  await ensureQuestions(db,'owner',[classifyTransaction({...tx,removed:true})],{now});
  assert.equal((await db.query("SELECT state FROM questions WHERE id='purpose:fixture'")).rows[0].state,'suppressed');
 }finally{await db.close();}
});

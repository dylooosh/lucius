import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {Ledger} from '../packages/ledger.mjs';
test('Acknowledging a purchase resolves its question and cancels a call; recognizing an ambiguous transfer does not invent its purpose',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES('owner','purchase','purchase','important','{\"kind\":\"purchase\"}'),('owner','classification','classification','review','{\"kind\":\"classification_review\"}');INSERT INTO questions(owner_id,id,event_id,state,text) VALUES('owner','purchase-question','purchase','open','Synthetic purchase'),('owner','purpose:transfer','classification','open','Synthetic transfer');INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at) VALUES('owner','call','call','call','{}','purchase-question',now())");
 const ledger=new Ledger(db);
 await ledger.applyIntent({owner:'owner',messageId:'ack',providerKey:'ack',channel:'text',content:'Yes, I recognize it',expectedVersion:0,intent:{type:'acknowledge_event',eventId:'purchase'}});
 assert.equal((await db.query("SELECT state FROM questions WHERE id='purchase-question'")).rows[0].state,'answered');assert.equal((await db.query('SELECT state FROM jobs')).rows[0].state,'cancelled');
 await ledger.applyIntent({owner:'owner',messageId:'ack2',providerKey:'ack2',channel:'text',content:'I recognize that transfer',expectedVersion:1,intent:{type:'acknowledge_event',eventId:'classification'}});
 assert.equal((await db.query("SELECT state FROM questions WHERE id='purpose:transfer'")).rows[0].state,'open');assert.equal((await db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);
 }finally{await db.close();}
});
test('Acknowledging multiple identified alerts cancels all associated calls atomically without inventing spending purposes',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('owner')");
  for(const id of ['one','two','classification']){
   await db.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES('owner',$1,$1,'important',$2)",[id,{kind:id==='classification'?'classification_review':'payment_review'}]);
   await db.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES('owner',$1,$2,'open','Synthetic review')",['q-'+id,id]);
   await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at) VALUES('owner',$1,$1,'event_call','{}',$2,now())",['call-'+id,'q-'+id]);
  }
  const ledger=new Ledger(db),apply=(eventIds,key)=>ledger.applyIntent({owner:'owner',messageId:key,providerKey:key,channel:'text',content:'I recognize both payments',expectedVersion:0,intent:{type:'acknowledge_events',eventIds}});
  await assert.rejects(apply(['one','unowned'],'bad'),/invalid_events/);assert.equal((await db.query("SELECT count(*) FROM events WHERE status='open'")).rows[0].count,3);
  await apply(['one','two','classification'],'ack-all');assert.equal((await db.query("SELECT count(*) FROM jobs WHERE state='cancelled'")).rows[0].count,3);assert.equal((await db.query("SELECT state FROM questions WHERE id='q-classification'")).rows[0].state,'open');assert.equal((await db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);
 }finally{await db.close();}
});

test('A final answer can retire a purchase question without inventing spending or shutting off other alerts',async()=>{
 const db=new PGlite();
 try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('owner')");
  for(const id of ['one','two','risk']){
   await db.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES('owner',$1,$1,'review',$2)",['classification:'+id,{kind:id==='risk'?'payment_review':'classification_review',transactionId:id}]);
   await db.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES('owner',$1,$2,'open','Synthetic question')",['purpose:'+id,'classification:'+id]);
  }
  const ledger=new Ledger(db);
  const act=(content,id='one',channel='voice',expectedVersion=0)=>ledger.applyIntent({owner:'owner',messageId:id,providerKey:id,channel,content,expectedVersion,intent:{type:'close_purpose_question',questionId:'purpose:'+id}});
  for(const text of ["I don't remember","It doesn't matter right now, ask tomorrow","Next question","[inaudible]","What if it doesn't matter?"])await assert.rejects(act(text),/invalid_question/);
  await assert.rejects(act('Drop it','risk'),/invalid_question/);
  await assert.rejects(act('Drop it','missing'),/invalid_question/);
  await act("I don't remember, probably paying her back, it doesn't matter.");
  const {ensureQuestions}=await import('../packages/questions.mjs');
  await ensureQuestions(db,'owner',[{id:'one',date:'2026-01-01',amountCents:5500,merchant:'Example',classification:{needsReview:true}}],{now:new Date('2026-01-12T12:00Z')});
  const rows=(await db.query("SELECT state,answer FROM questions WHERE id LIKE 'purpose:%' ORDER BY id")).rows;
  assert.deepEqual(rows.map(r=>r.state),['answered','open','open']);
  assert.match(rows[0].answer,/probably paying her back/);
  await act('That’s all I remember','two','text',1);
  assert.equal((await db.query("SELECT count(*) FROM transaction_annotations")).rows[0].count,0);
 }finally{await db.close();}
});

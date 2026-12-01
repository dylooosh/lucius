import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';import{Ledger}from'../packages/ledger.mjs';import{recoverWorkerConflict,workerFailureCode}from'../packages/worker-recovery.mjs';
test('A refresh conflict promptly releases only its own active lease without exhausting retries or changing committed messages',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
  const ledger=new Ledger(db),now='2026-11-30T20:00:00Z';await ledger.enqueue('owner','reply-job','inbound_text',{},now);
  const first=await ledger.lease(now,'2026-11-30T20:05:00Z');
  assert.deepEqual(await recoverWorkerConflict(db,{job:first,error:Error('stale_version'),now}),{code:'stale_version',retryable:true});
  const queued=(await db.query('SELECT * FROM jobs')).rows[0];assert.equal(queued.state,'queued');assert.equal(queued.attempts,0);assert.equal(new Date(queued.due_at).toISOString(),'2026-11-30T20:00:30.000Z');
  const second=await ledger.lease('2026-11-30T20:00:30Z','2026-11-30T20:05:30Z');
  await recoverWorkerConflict(db,{job:first,error:Error('stale_version'),now});assert.equal((await db.query('SELECT * FROM jobs')).rows[0].lease_token,second.lease_token);
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner','receipt','ack:receipt','text','{}','sent')");await ledger.finish(second);
  await recoverWorkerConflict(db,{job:second,error:Error('stale_version'),now});assert.equal((await db.query('SELECT state FROM jobs')).rows[0].state,'done');assert.equal((await db.query('SELECT state FROM outbox')).rows[0].state,'sent');
 }finally{await db.close();}
});
test('Worker diagnostics expose bounded operational categories, never provider bodies or arbitrary error values',()=>{
 assert.equal(workerFailureCode(Error('stale_version')),'stale_version');assert.equal(workerFailureCode({code:'40001'}),'database_conflict');assert.equal(workerFailureCode({status:429,message:'private provider body'}),'model_rate_limited');
 for(const error of [{code:'private account identifier'},Error('private record'),Error('secret_token_value'),{response:{data:'private response'}}])assert.equal(workerFailureCode(error),'runtime_unavailable');
});


test('A quota outage preserves a requested update for a bounded later probe without exhausting its lease attempts',async()=>{
 const db=new PGlite();try{await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO jobs(owner_id,id,key,kind,payload,due_at,state,attempts,lease_token) VALUES('owner','waiting','waiting','requested_update','{}',now(),'running',5,'lease')");
 const job=(await db.query("SELECT * FROM jobs WHERE id='waiting'")).rows[0];const result=await recoverWorkerConflict(db,{job,error:{code:'inference_unavailable',providerCode:'subscription_sharing_usage_limit_exceeded'},now:'2026-12-01T20:00:00Z'});assert.equal(result.retryable,true);assert.equal(result.code,'model_rate_limited');const next=(await db.query("SELECT * FROM jobs WHERE id='waiting'")).rows[0];assert.equal(next.state,'queued');assert.equal(next.attempts,4);assert.equal(next.lease_token,null);assert.equal(new Date(next.due_at).toISOString(),'2026-12-01T20:15:00.000Z');
 }finally{await db.close();}
});

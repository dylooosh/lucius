import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {recordInferenceResult,inferenceFailureCode} from '../packages/model-health.mjs';
import {Ledger} from '../packages/ledger.mjs';import {recoverWorkerConflict} from '../packages/worker-recovery.mjs';
const setup=async()=>{const db=new PGlite();for(const f of ['001_core.sql','004_provider_incidents.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");return db;};
test('Meaningful model outages notify once, recover held work and never leak provider bodies or trigger calls',async()=>{
 const db=await setup();try{
  const args={owner:'owner',notify:true,now:'2026-11-30T20:00:00Z'};
  assert.equal((await recordInferenceResult(db,{...args,error:{status:500,message:'synthetic-secret'}})).noticeQueued,false);
  assert.equal((await recordInferenceResult(db,{...args,error:{status:503}})).noticeQueued,false);
  assert.equal((await recordInferenceResult(db,{...args,error:{status:503}})).noticeQueued,true);
  await recordInferenceResult(db,{...args,error:{status:503}});assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,1);
  await db.query("UPDATE outbox SET state='sent'");
  const ledger=new Ledger(db);await ledger.enqueue('owner','failed-message','inbound_text',{},args.now);const job=await ledger.lease(args.now,'2026-11-30T20:05:00Z');await db.query('UPDATE jobs SET attempts=5');
  await recoverWorkerConflict(db,{job,error:{status:429},now:args.now});assert.equal((await db.query('SELECT state FROM jobs')).rows[0].state,'queued');
  await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at,state,attempts) VALUES('owner','legacy','legacy','inbound_text',$1,now(),'held',5)",[{workerFailure:{code:'model_rate_limited'}}]);
  const recover=await recordInferenceResult(db,{...args,now:'2026-11-30T20:20:00Z'});assert.equal(recover.noticeQueued,true);
  const jobs=(await db.query('SELECT * FROM jobs')).rows;assert.equal(jobs.length,2);assert.ok(jobs.every(j=>j.state==='queued'&&j.attempts===0&&!j.payload.workerFailure));
  const all=(await db.query('SELECT * FROM outbox')).rows;assert.equal(all.length,2);assert.ok(all.every(o=>o.channel==='text'));assert.doesNotMatch(JSON.stringify(all),/synthetic-secret/);
  await recordInferenceResult(db,{...args});assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,2);
 }finally{await db.close();}
});
test('Quiet-hour outages resolved before delivery cancel stale notices without sending an irrelevant recovery text',async()=>{
 const db=await setup();try{
  const args={owner:'owner',notify:true,now:'2026-11-30T09:00:00Z'};
  assert.equal((await recordInferenceResult(db,{...args,error:{status:401}})).noticeQueued,true);
  assert.equal((await recordInferenceResult(db,{...args,now:'2026-11-30T09:01:00Z'})).noticeQueued,false);
  const rows=(await db.query('SELECT state FROM outbox')).rows;assert.deepEqual(rows,[{state:'cancelled'}]);
  assert.equal(inferenceFailureCode({code:'oauth_http_401'}),'model_auth_unavailable');assert.equal(inferenceFailureCode({providerCode:'usage_limit_reached'}),'model_rate_limited');
 }finally{await db.close();}
});

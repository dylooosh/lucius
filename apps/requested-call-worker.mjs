import {handleAlertCall} from '../packages/alert-worker.mjs';
import {runtimeConfig} from '../packages/runtime-config.mjs';import {Ledger,PgDatabase} from '../packages/ledger.mjs';import {claimRequestedCall} from '../packages/requested-calls.mjs';
import pg from 'pg';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
const cfg=await runtimeConfig();if(!cfg.ownerRequestedCalls&&!(cfg.liveCalls&&cfg.alertPolicy?.enabled))process.exit(0);
const run=promisify(execFile),pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:3}),db=new PgDatabase(pool),ledger=new Ledger(db),lock=await pool.connect();
try{
 if(!(await lock.query('SELECT pg_try_advisory_lock(719345) AS locked')).rows[0].locked)process.exitCode=0;
 else{
 const owners=(await db.query('SELECT id FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');const owner=owners[0].id;
 await db.transaction(async tx=>{
  if(!(await tx.query('SELECT pg_try_advisory_xact_lock(719343) AS ok')).rows[0].ok)return;
  await tx.query("UPDATE call_sessions SET state='ended' WHERE owner_id=$1 AND state IN ('connected','dialing','preparing')",[owner]);
  await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND state='queued' AND channel='voice'",[owner]);
  await tx.query(`UPDATE jobs SET state='held',lease_token=NULL,lease_until=NULL,payload=payload||jsonb_build_object('heldReason',case when state='running' then 'lost_call_worker' else 'expired_call_window' end)
   WHERE owner_id=$1 AND kind IN ('requested_call','event_call') AND ((state='running' AND lease_until<now()) OR (state='queued' AND due_at<now()-interval '1 hour'))`,[owner]);
 });
 const job=await ledger.lease(new Date().toISOString(),new Date(Date.now()+800000).toISOString(),{kinds:[...(cfg.ownerRequestedCalls?['requested_call']:[]),...(cfg.liveCalls&&cfg.alertPolicy?.enabled?['event_call']:[])]});
 if(job){
 if(job.kind==='event_call'){
  const currentOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner])).rows[0];
  console.log(JSON.stringify(await handleAlertCall({db,ledger,owner:currentOwner,job,config:cfg,run})));
 }else{
  const claim=await claimRequestedCall(db,{owner,job});
  let held=claim.allowed?null:claim.reason,connected=false;
  if(claim.allowed){try{
   const {stdout}=await run('/usr/local/bin/node',['/opt/lucius/apps/voice-call.mjs','--requested-job',job.id,job.lease_token],{maxBuffer:1024*1024});
   connected=stdout.split('\n').some(line=>{try{return JSON.parse(line).voiceConnected===true;}catch{return false;}});
   if(!connected)held='call_not_connected';
  }catch(error){connected=String(error.stdout||'').split('\n').some(line=>{try{return JSON.parse(line).voiceConnected===true;}catch{return false;}});held=connected?'conversation_interrupted':'call_unavailable';}}
  const current=(await db.query('SELECT state FROM jobs WHERE owner_id=$1 AND id=$2',[owner,job.id])).rows[0];
  if(current?.state==='cancelled')held='cancelled_request';
  if(held){await db.query("UPDATE jobs SET state='held',lease_until=NULL WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[owner,job.id,job.lease_token]);
   if(claim.allowed&&held!=='cancelled_request')await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT DO NOTHING",[owner,randomUUID(),'reply:call-request:'+job.id,{bubbles:[connected?"The call ended before I could finish. You can text me if you'd like to continue.":"I couldn't get the call connected. Text me ‘call me’ when you're ready to try again."]}]);
  }else await ledger.finish(job);
  await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'requested_call_outcome',$3,$4)",[randomUUID(),owner,job.id,{connected,held}]);
  console.log(JSON.stringify({requestedCallFinished:true,connected,held}));
 }
 }
 }
}catch{console.log(JSON.stringify({requestedCallHeld:true}));process.exitCode=1;}
finally{await lock.query('SELECT pg_advisory_unlock(719345)');lock.release();await pool.end();}

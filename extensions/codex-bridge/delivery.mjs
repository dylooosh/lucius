// Deliver only Codex technical notices independently of inference availability.
import pg from'pg';import{execFile}from'node:child_process';import{promisify}from'node:util';
import{PgDatabase}from'../../packages/ledger.mjs';import{deliverOne}from'../../packages/delivery.mjs';import{runtimeConfig}from'../../packages/runtime-config.mjs';import{alertQuietTime}from'../../packages/alert-policy.mjs';
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2}),lock=await pool.connect(),run=promisify(execFile);
try{
 if((await lock.query('SELECT pg_try_advisory_lock(719342) AS locked')).rows[0].locked){
  const cfg=await runtimeConfig();
  if(cfg.liveReplies&&!alertQuietTime(new Date().toISOString(),cfg.alertPolicy).quiet){
   const result=await deliverOne(new PgDatabase(pool),{send:async({payload})=>{const{stdout}=await run('/usr/local/bin/linq',['messages','send',cfg.chatId,'--message',payload.bubbles.join('\n\n'),'--json'],{timeout:60000,maxBuffer:1048576});const r=JSON.parse(stdout);return{id:r.message?.id||r.id};}},{enabled:true,keyPatterns:['operational:codex-%']});console.log(JSON.stringify(result));
  }
 }
}finally{await lock.query('SELECT pg_advisory_unlock(719342)');lock.release();await pool.end();}

import {randomUUID} from 'node:crypto';
import {localDate} from './finance.mjs';
export function isWorkPause(text){return /^(?:(?:hey|hi)[, ]+)?(?:lucius[, ]+)?(?:i(?:['’]m| am) at work|i(?:['’]m| am) working)(?:[.! ,].*)?$/i.test(String(text).trim());}
export async function pauseCallsForWork(db,{owner,job,now=new Date().toISOString()}){
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  const key='reply:work-pause:'+job.id;
  if((await tx.query('SELECT id FROM outbox WHERE owner_id=$1 AND key=$2',[owner,key])).rows.length)return {duplicate:true};
  const day=localDate(now);
  await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{callsPausedDate}',$2::jsonb),version=version+1 WHERE id=$1",[owner,JSON.stringify(day)]);
  await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND kind='event_call' AND state IN ('queued','running')",[owner]);
  await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4)",[owner,randomUUID(),key,{bubbles:["I'll hold proactive calls for today. Text me ‘call me’ when you're ready after work."]}]);
  await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'pause_calls_for_work',$3,$4)",[randomUUID(),owner,job.id,{pacificDate:day}]);
  return {pausedDate:day};
 });
}

import {randomUUID} from 'node:crypto';
export function inferenceFailureCode(error){
 if(error?.status===429||['rate_limit_exceeded','insufficient_quota','usage_limit_reached','subscription_sharing_usage_limit_exceeded'].includes(error?.providerCode)||error?.code==='inference_cooldown')return 'model_rate_limited';
 if([401,403].includes(error?.status)||['sign_in_required','reauthentication_required','inference_scope_missing','identity_mismatch','invalid_rotation','oauth_http_400','oauth_http_401','oauth_http_403'].includes(error?.code))return 'model_auth_unavailable';
 return 'model_unavailable';
}
const notices={model_rate_limited:'A ChatGPT usage limit is holding up my replies. This connection uses your shared Codex / ChatGPT work allowance; it does not have a separate free allowance. You can check the app and plan limits at https://chatgpt.com/settings/usage. I haven’t switched to a paid service.',model_auth_unavailable:'My ChatGPT sign-in needs attention. Replies that need it are paused; your pending questions are still saved.',model_unavailable:'I’m having trouble reaching ChatGPT. Replies that need it are waiting in the queue. Bank syncing and saved reminders run separately.'};
export async function recordInferenceResult(db,{owner,error=null,notify=false,now=new Date().toISOString()}){
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  await tx.query("INSERT INTO provider_incidents(owner_id,provider) VALUES($1,'chatgpt') ON CONFLICT DO NOTHING",[owner]);
  const previous=(await tx.query("SELECT * FROM provider_incidents WHERE owner_id=$1 AND provider='chatgpt' FOR UPDATE",[owner])).rows[0];
  const code=error?inferenceFailureCode(error):null,first=previous.first_failed_at?new Date(previous.first_failed_at).toISOString():now;
  const count=error?previous.failure_count+1:0,meaningful=!!error&&(code!=='model_unavailable'||count>=3||Date.parse(now)-Date.parse(first)>=900000);
  const notifyFailure=notify&&meaningful&&!previous.notice_key;
  let notifyRecovery=notify&&!error&&!!previous.notice_key;
  if(!error&&previous.notice_key){
   const notice=(await tx.query('SELECT state FROM outbox WHERE owner_id=$1 AND key=$2 FOR UPDATE',[owner,previous.notice_key])).rows[0];
   if(notice?.state==='queued')await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND key=$2 AND state='queued'",[owner,previous.notice_key]);
   notifyRecovery=notifyRecovery&&['sent','sending','uncertain'].includes(notice?.state);
  }
  let noticeKey=previous.notice_key;
  if(notifyFailure||notifyRecovery){
   const key='operational:model:'+(error?'outage:':'recovery:')+Date.parse(first);
   const text=error?notices[code]:'ChatGPT is responding again. Pending messages and reports remain in the queue.';
   await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT(owner_id,key) DO NOTHING",[owner,randomUUID(),key,{bubbles:[text],operational:true}]);
   noticeKey=key;
  }
  await tx.query("UPDATE provider_incidents SET first_failed_at=$2,last_failed_at=$3,last_success_at=$4,failure_count=$5,error_class=$6,notice_key=$7 WHERE owner_id=$1 AND provider='chatgpt'",[owner,error?first:null,error?now:previous.last_failed_at,error?previous.last_success_at:now,count,code,error?noticeKey:null]);
  await tx.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'chatgpt',$2,$3,$4) ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,error_class=excluded.error_class",[owner,error?(meaningful?'error':'degraded'):'healthy',now,code]);
  if(!error)await tx.query("UPDATE jobs SET state='queued',attempts=0,due_at=$2,lease_until=NULL,lease_token=NULL,payload=payload-'workerFailure' WHERE owner_id=$1 AND state IN ('held','queued') AND kind IN ('inbound_text','requested_update','daily','month-end','month-end-correction','event_text') AND payload->'workerFailure'->>'code' IN ('model_rate_limited','model_auth_unavailable','provider_unavailable','model_unavailable')",[owner,now]);
  return{status:error?(meaningful?'error':'degraded'):'healthy',noticeQueued:notifyFailure||notifyRecovery};
 });
}

export async function checkModelCooldown(db,owner,{now=Date.now()}={}){
 const incident=(await db.query("SELECT error_class,last_failed_at FROM provider_incidents WHERE owner_id=$1 AND provider='chatgpt'",[owner])).rows[0];
 if(incident?.error_class==='model_rate_limited'&&now-Date.parse(incident.last_failed_at)<15*60000)throw Object.assign(Error('inference_cooldown'),{code:'inference_cooldown'});
}

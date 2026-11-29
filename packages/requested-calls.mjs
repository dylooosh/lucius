import {randomUUID} from 'node:crypto';
export function isImmediateCallRequest(text){
 const value=String(text).toLowerCase().replace(/[’]/g,"'").trim();
 if(/\b(?:(?:don't|do not|never) (?:call|phone|ring)|stop calling|cancel (?:the )?call|no more calls|not now|if i|if you|he said|she said|you said)\b/.test(value))return false;
 if(/\b(?:why|whether|didn't|haven't|couldn't|do you|did you|when i|when you|what happens|how (?:do|does|would)|example|test phrase|the words|said|asked (?:me|you) to)\b/.test(value))return false;
 if(/\b(?:give me a call|on the phone) (?:tomorrow|tonight|later|at\b|in\b|after\b|when\b|once\b|next\b)/.test(value))return false;
 if(/\b(?:call|phone|ring) me (?:tomorrow|tonight|later|at\b|in\b|after\b|before\b|when\b|once\b|next\b)|\b(?:tomorrow|tonight|later)[, ]+(?:please )?(?:call|phone|ring)\b/.test(value))return false;
 if(/^(?:(?:can|could|would|will) you |please )?call(?: me)?(?: please)?(?: now)?[.!?]*$/.test(value))return true;
 const direct=value.replace(/^(?:(?:hey|hi)[, ]+)?(?:lucius[, ]+)?/,'').replace(/^(?:actually|okay|ok|yes|yeah)[, ]+/,'');
 return /^(?:(?:(?:can|could|would|will) (?:you|u)|i(?:'d| would) like you to|i (?:want|need) you to|you (?:can|could)) (?:please |just )?|please )?(?:(?:call|phone|ring) me\b|give me a call\b|call instead\b)/.test(direct)||/^(?:let's|can we|could we) (?:talk|speak) (?:on the phone|instead of (?:texting|text))\b|^i(?:'d| would) rather (?:talk|speak) than text\b|^(?:don't|do not) text(?: me)?[, ]+(?:please )?call me\b/.test(direct);

}
export function isCallCancellation(text){
 return /^(?:please )?(?:never ?mind|(?:do not|don't) call(?: me)?(?: now| tonight| today| again| anymore)?|cancel (?:the )?call|stop calling(?: me)?|not now)[.! ]*$/i.test(String(text).trim().replace(/[’]/g,"'"));
}
export async function queueInboundJob(tx,{owner,messageId,providerKey,chatId,text,ownerRequestedCalls=false}){
 await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
 if(ownerRequestedCalls&&isCallCancellation(text))await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND kind='requested_call' AND state IN ('queued','running')",[owner]);
 if(ownerRequestedCalls&&isImmediateCallRequest(text)){
  await tx.query("UPDATE jobs j SET state='held' FROM messages m WHERE j.owner_id=$1 AND m.owner_id=j.owner_id AND m.id=j.payload->>'messageId' AND j.kind='requested_call' AND j.state='queued' AND m.created_at<now()-interval '5 minutes'",[owner]);
  const active=(await tx.query("SELECT id FROM jobs WHERE owner_id=$1 AND kind='requested_call' AND (state='queued' OR (state='running' AND lease_until>now())) LIMIT 1",[owner])).rows[0];
  if(active)return {coalesced:true};
  await tx.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES($1,$2,$3,'requested_call',$4,now()) ON CONFLICT DO NOTHING",[owner,randomUUID(),'request:'+messageId,{messageId,chatId}]);
  return {callQueued:true};
 }
 await tx.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES($1,$2,$3,'inbound_text',$4,now()) ON CONFLICT DO NOTHING",[owner,randomUUID(),'inbound:'+providerKey,{messageId,chatId}]);
 return {textQueued:true};
}
export async function requestedCallEligibility(db,{owner,jobId,leaseToken,now=new Date().toISOString()}){
 const job=(await db.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND kind='requested_call'",[owner,jobId])).rows[0];
 if(job?.state!=='running'||job.lease_token!==leaseToken)return {allowed:false,reason:'inactive_request'};
 const message=(await db.query("SELECT * FROM messages WHERE owner_id=$1 AND id=$2 AND channel='text' AND direction='inbound'",[owner,job.payload.messageId])).rows[0];
 if(!message?.provider_key.startsWith('linq:')||!isImmediateCallRequest(message.content))return {allowed:false,reason:'unverified_request'};
 const age=Date.parse(now)-Date.parse(message.created_at);
 if(age>5*60000||age< -60000)return {allowed:false,reason:'expired_request'};
 const later=(await db.query("SELECT content FROM messages WHERE owner_id=$1 AND channel='text' AND direction='inbound' AND created_at>$2",[owner,message.created_at])).rows;
 if(later.some(m=>/\b(?:never mind|nevermind|don't call|do not call|stop calling|cancel (?:the )?call|not now)\b/i.test(m.content)))return {allowed:false,reason:'cancelled_request'};
 return {allowed:true,job,message};
}
export async function claimRequestedCall(db,{owner,job,now=new Date().toISOString()}){
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  const eligibility=await requestedCallEligibility(tx,{owner,jobId:job.id,leaseToken:job.lease_token,now});
  if(!eligibility.allowed)return eligibility;
  if(eligibility.job.payload.dispatchStartedAt)return {allowed:false,reason:'previous_dispatch_uncertain'};
  await tx.query('UPDATE jobs SET payload=$3 WHERE owner_id=$1 AND id=$2',[owner,job.id,{...eligibility.job.payload,dispatchStartedAt:now}]);
  return eligibility;
 });
}

export async function renewActiveRequestedCall(db,{owner,jobId,leaseToken,now=new Date().toISOString()}){
 const until=new Date(Date.parse(now)+90000).toISOString();
 const result=await db.query("UPDATE jobs SET lease_until=$4 WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND kind='requested_call' AND state='running' AND payload->>'dispatchStartedAt' IS NOT NULL RETURNING id",[owner,jobId,leaseToken,until]);
 return result.rows.length===1;
}

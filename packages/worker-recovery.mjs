const internalCodes=new Set(['background_limit','stale_version','concurrent_sync_retry','uncommitted_claim','unsupported_financial_action_claim','unreferenced_financial_amount','unknown_fact_reference','untracked_question','invalid_reply','empty_reply','unknown_question_binding','invalid_alert_question_binding','unexpected_report_mutation','unexpected_text_mutation','unexpected_scenario_mutation','invalid_intent','unsupported_intent','invalid_question','invalid_transaction','invalid_analysis_request','invalid_update_request','invalid_update_date','read_tool_limit','unexpected_analysis_mutation','paragraph_edit_changed_content','invalid_event','invalid_events','reminders_not_enabled']);
export function workerFailureCode(error){
 if(['inference_cooldown','inference_unavailable','inference_failed','stream_interrupted','sign_in_required','reauthentication_required','inference_scope_missing','identity_mismatch','invalid_rotation','oauth_http_400','oauth_http_401','oauth_http_403'].includes(error?.code)){
  if(['sign_in_required','reauthentication_required','inference_scope_missing','identity_mismatch','invalid_rotation','oauth_http_400','oauth_http_401','oauth_http_403'].includes(error.code))return 'model_auth_unavailable';
  if(error?.code==='inference_cooldown'||error?.status===429||['rate_limit_exceeded','insufficient_quota','usage_limit_reached','subscription_sharing_usage_limit_exceeded'].includes(error?.providerCode))return 'model_rate_limited';
  if(error?.status===401||error?.status===403)return 'model_auth_unavailable';
  return 'model_unavailable';
 }
 if(internalCodes.has(error?.message))return error.message;
 if(error?.status===429)return 'model_rate_limited';
 if(error?.status===401||error?.status===403)return 'model_auth_unavailable';
 if(Number.isInteger(error?.status)&&error.status>=500&&error.status<=599)return 'provider_unavailable';
 if(['40001','40P01'].includes(error?.code))return 'database_conflict';
 return 'runtime_unavailable';
}
export async function recoverWorkerConflict(db,{job,error,now=new Date().toISOString()}){
 const code=workerFailureCode(error),providerWait=['model_rate_limited','model_unavailable','provider_unavailable'].includes(code),retryable=providerWait||['stale_version','concurrent_sync_retry','database_conflict'].includes(code);
 if(retryable&&job)await db.query("UPDATE jobs SET state='queued',due_at=$4,lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1),payload=CASE WHEN $5::jsonb IS NULL THEN payload ELSE jsonb_set(payload,'{workerFailure}',$5::jsonb) END WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[job.owner_id,job.id,job.lease_token,new Date(Date.parse(now)+(providerWait?15*60000:30000)).toISOString(),providerWait?JSON.stringify({code,at:now}):null]);
 if(!retryable&&job)await db.query("UPDATE jobs SET state=CASE WHEN $4::jsonb->>'code'='background_limit' OR attempts>=5 OR (kind='month-end-correction' AND $4::jsonb->>'code'='empty_reply' AND attempts>=2) THEN 'held' ELSE state END,payload=jsonb_set(payload,'{workerFailure}',$4::jsonb) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[job.owner_id,job.id,job.lease_token,JSON.stringify({code,at:now})]);
 return {code,retryable};
}

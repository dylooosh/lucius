const internalCodes=new Set(['stale_version','concurrent_sync_retry','uncommitted_claim','unsupported_financial_action_claim','unreferenced_financial_amount','unknown_fact_reference','untracked_question','invalid_reply','empty_reply','unknown_question_binding','invalid_alert_question_binding','unexpected_report_mutation','unexpected_text_mutation','unexpected_scenario_mutation','invalid_intent','unsupported_intent','invalid_question','invalid_transaction','invalid_event','invalid_events','reminders_not_enabled']);
export function workerFailureCode(error){
 if(internalCodes.has(error?.message))return error.message;
 if(error?.status===429)return 'model_rate_limited';
 if(error?.status===401||error?.status===403)return 'model_auth_unavailable';
 if(Number.isInteger(error?.status)&&error.status>=500&&error.status<=599)return 'provider_unavailable';
 if(['40001','40P01'].includes(error?.code))return 'database_conflict';
 return 'runtime_unavailable';
}
export async function recoverWorkerConflict(db,{job,error,now=new Date().toISOString()}){
 const code=workerFailureCode(error),retryable=['stale_version','concurrent_sync_retry','database_conflict'].includes(code);
 if(retryable&&job)await db.query("UPDATE jobs SET state='queued',due_at=$4,lease_until=NULL,lease_token=NULL,attempts=GREATEST(0,attempts-1) WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[job.owner_id,job.id,job.lease_token,new Date(Date.parse(now)+30000).toISOString()]);
 return {code,retryable};
}

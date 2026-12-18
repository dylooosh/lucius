export function observe(store,db,owner){
 store.onUsage=(task,counts)=>db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES(gen_random_uuid()::text,$1,'inference',$2,$3)",[owner,task,counts]);
}
export async function usageSummary(db,owner){
 const query=async sql=>(await db.query(sql,[owner])).rows;
 return {
  scope:'Last 24 hours of local instrumentation only. No provider quota percentage available.',
  generations:await query("SELECT source_id AS task,detail->>'status' AS status,count(*) AS calls,sum((detail->>'inputTokens')::bigint) AS inputs,sum((detail->>'outputTokens')::bigint) AS outputs FROM audit_log WHERE owner_id=$1 AND action='inference' AND created_at>now()-interval '24 hours' GROUP BY source_id,detail->>'status'"),
  health:await query("SELECT provider,status,error_class,checked_at FROM provider_health WHERE owner_id=$1 AND provider IN ('chatgpt','background_generation','followup_review')"),
  backlog:await query("SELECT kind,state,count(*) FROM jobs WHERE owner_id=$1 AND state IN ('queued','held','running') AND due_at<=now() GROUP BY kind,state"),
  tokensPerReply:await query("SELECT round(sum((detail->>'inputTokens')::numeric)/NULLIF((SELECT count(DISTINCT split_part(provider_key,':bubble:',1)) FROM messages WHERE owner_id=$1 AND channel='text' AND direction='outbound' AND created_at>now()-interval '24 hours' AND (provider_key LIKE 'outbound:reply:%' OR provider_key LIKE 'outbound:ack:%')),0)) AS input_tokens_per_sent_reply_including_failed_drafts FROM audit_log WHERE owner_id=$1 AND action='generation' AND detail->>'channel'='text' AND source_id IN ('inbound_text','after_commit') AND created_at>now()-interval '24 hours'"),
  sends:await query("SELECT count(*) AS outbound_bubbles FROM messages WHERE owner_id=$1 AND direction='outbound' AND created_at>now()-interval '24 hours'"),
  delays:await query("SELECT action,detail->>'reason' AS reason FROM audit_log WHERE owner_id=$1 AND action='followup_delayed' AND created_at>now()-interval '24 hours'"),
  followups:await query("SELECT count(*) AS review_reservations FROM audit_log WHERE owner_id=$1 AND action='followup_review_reserved' AND created_at>now()-interval '24 hours'"),
  cancelledAllTime:await query("SELECT count(*) FROM outbox WHERE owner_id=$1 AND state='cancelled' AND key LIKE 'follow:%'")
 };
}
export function focusPacket(packet,message,refs){
 const p={...packet,history:packet.history.slice(-10)};
 if(p.dailyCheckIn){
  for(const key of ['cashFlowEstimates','recurringCashFlow','recentAnalyses','resolvedAnswers','cashFlowSchedules','balances','reminders'])delete p[key];
  p.liabilities=p.liabilities?.filter(l=>l.nextPaymentDueDate&&Math.abs(Date.parse(l.nextPaymentDueDate)-Date.parse(p.facts.date))<=3*86400000);
  for(const key of Object.keys(refs))if(/^(balance|schedule|recurrence)\./.test(key)||key.startsWith('liability.')&&!p.liabilities?.some(l=>key.startsWith('liability.'+l.accountId+'.')))delete refs[key];
 }
 const detailed=/\b(?:all|every|those|these|last|previous|label|classify|edit|save|change|explain|why|rule|remember|reimburse\w*|refund\w*|transaction\w*)\b/i.test(message);
 if(detailed&&!p.dailyCheckIn)return p;
 const recent=p.recentTransactions||[];
 const words=String(message).toLowerCase().match(/[a-z]{4,}/g)||[];
 p.recentTransactions=recent.filter((t,i)=>i<8||words.some(w=>t.merchant?.toLowerCase().includes(w))||p.questions.some(q=>q.id==='purpose:'+t.id)||t.id===p.activeAlert?.transactionId);
 const keep=new Set([...p.recentTransactions,...(p.spendingReview?.entries||[])].map(t=>t.id));
 for(const key of Object.keys(refs))if(key.startsWith('transaction.')&&!keep.has(key.slice(12,-7)))delete refs[key];
 p.annotations=(p.annotations||[]).filter((a,i)=>i<4||keep.has(a.transaction_id));
 p.resolvedAnswers=p.resolvedAnswers?.slice(-5);
 p.rules=p.rules?.filter(r=>!r.revoked_at&&!['transaction_note_override','transaction_category_override','owner_guideline','reimbursement_group'].includes(r.definition.action));
 if(!p.dailyCheckIn&&!p.activeAlert&&!/\b(?:cash|pay|owe|due|bill|afford|loan|car|balance|income|forecast|debt|schedule|paycheck|rent|card)\b/i.test(message)){
  for(const key of ['recurringCashFlow','cashFlowSchedules','cashFlow','liabilities','balances','cashFlowEstimates'])delete p[key];
  for(const key of Object.keys(refs))if(/^(balance|liability|schedule|recurring|cashFlow)\./.test(key))delete refs[key];
 }
 return p;
}
export function usageQuestion(text){
 return /\b(?:usage|tokens?|rate.limit|quota|usage limit)\b/i.test(text)&&/^(?:why|what|how|is|did|are|was|were|which|can you explain)\b/i.test(text.trim())&&!/\b(?:codex project|tell|send|call|remind|save|change|cancel|edit|set|classify|pay|approve|buy|delete|also|and|then|forward|update|please|actually)\b|[;\n$]|[?.!]\s*\S/i.test(text)&&text.length<180;
}
export async function combineBacklog(db,owner){
 return db.transaction(async tx=>{
  const rows=(await tx.query("SELECT j.id,j.payload,m.content,m.created_at FROM jobs j JOIN messages m ON m.owner_id=j.owner_id AND j.payload->>'messageId'=m.id WHERE j.owner_id=$1 AND j.state='queued' AND j.kind='inbound_text' AND j.due_at<=now() AND m.direction='inbound' ORDER BY m.created_at LIMIT 8 FOR UPDATE OF j",[owner])).rows;
  const first=rows[0];
  if(!first||!usageQuestion(first.content))return;
  const group=[];
  for(const row of rows.slice(1)){
   if(!usageQuestion(row.content)||new Date(row.created_at)-new Date(first.created_at)>900000||row.payload.combined)break;
   group.push(row);
  }
  if(!group.length)return;
  const combined=[...new Set([...(first.payload.combined||[]),...group.map(r=>r.content)])].filter(t=>t!==first.content);
  await tx.query("UPDATE jobs SET payload=payload||$3::jsonb WHERE owner_id=$1 AND id=$2",[owner,first.id,{combined}]);
  await tx.query("UPDATE jobs SET state='cancelled',payload=payload||$3::jsonb WHERE owner_id=$1 AND id=ANY($2::text[])",[owner,group.map(r=>r.id),{combinedInto:first.id}]);
 });
}
export async function guardBackground(db,owner,phase){
 const row=(await db.query("SELECT count(*)::int AS attempts FROM audit_log WHERE owner_id=$1 AND action='generation' AND source_id=$2 AND created_at>now()-interval '24 hours' AND created_at>coalesce((SELECT max(created_at) FROM messages WHERE owner_id=$1 AND direction='outbound' AND provider_key LIKE 'outbound:'||$2||':%'),now()-interval '24 hours')",[owner,phase])).rows[0];
 if(row.attempts<3)return;
 await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'background_generation','degraded',now(),'drafts_without_delivery') ON CONFLICT(owner_id,provider) DO UPDATE SET checked_at=now(),status='degraded',error_class='drafts_without_delivery'",[owner]);
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,gen_random_uuid()::text,'operational:draft-limit:'||current_date,'text',$2) ON CONFLICT DO NOTHING",[owner,{operational:true,bubbles:['I paused repeated report drafts because delivery hasn’t been confirmed. You can still request an update.']}]);
 throw Error('background_limit');
}

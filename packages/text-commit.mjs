import {planReply} from './conversation.mjs';

// The durable receipt remains usable if wording generation is unavailable.
// Replace it only with a reply grounded in the successfully committed version.
export async function refreshCommittedTextReply({db,auth,ownerId,messageId,message,intent,channelCapabilities={},planner=planReply}){
 const owner=(await db.query('SELECT * FROM owners WHERE id=$1',[ownerId])).rows[0];
 const row=(await db.query("SELECT o.key,o.payload FROM outbox o JOIN messages m ON m.owner_id=o.owner_id AND o.key='ack:'||m.provider_key WHERE o.owner_id=$1 AND m.id=$2 AND o.channel='text' AND o.state='queued'",[ownerId,messageId])).rows[0];
 if(!owner||!row)throw Error('missing_committed_text_change');
 const reminder=['create_reminder','cancel_reminder'].includes(intent.type)?(await db.query("SELECT id,payload,due_at,state FROM jobs WHERE owner_id=$1 AND kind='reminder' AND ((payload->>'sourceMessage'=$2 AND $3='create_reminder') OR (id=$4 AND $3='cancel_reminder')) ORDER BY due_at DESC LIMIT 1",[ownerId,messageId,intent.type,intent.reminderId||null])).rows[0]:null;
 if(['create_reminder','cancel_reminder'].includes(intent.type)&&!reminder)throw Error('committed_reminder_missing');
 const plan=await planner({db,owner,auth,message,channel:'text',conversationPhase:'after_commit',channelCapabilities,committedChange:{...(reminder?{reminder:{id:reminder.id,text:reminder.payload.text,requestedAt:reminder.payload.requestedAt,dueAt:new Date(reminder.due_at).toISOString(),state:reminder.state}}:{}),guideline:intent.guideline||null,type:intent.type,questionId:intent.questionId||null,transactionIds:intent.transactionId?[intent.transactionId]:(intent.entries||[]).map(e=>e.transactionId),acknowledgement:row.payload.bubbles.join(' ')}});
 if(plan.intent)throw Error('unexpected_text_mutation');
 if(!Array.isArray(plan.bubbles)||!plan.bubbles.length||plan.bubbles.some(b=>typeof b!=='string'||!b.trim()))throw Error('empty_committed_text');
 await db.transaction(async tx=>{
  const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[ownerId])).rows[0];
  if(Number(current?.version)!==Number(owner.version))throw Error('stale_version');
  const changed=await tx.query("UPDATE outbox SET payload=$3 WHERE owner_id=$1 AND key=$2 AND channel='text' AND state='queued' RETURNING id",[ownerId,row.key,{...row.payload,bubbles:plan.bubbles,...(plan.questionIds?.length?{questionIds:plan.questionIds}:{}),...(plan.analysisRequest?{analysisRequest:plan.analysisRequest}:{}),...(plan.reportContext?{reportContext:plan.reportContext,ledgerVersion:Number(owner.version)}:{})}]);
  if(!changed.rows.length)throw Error('text_acknowledgement_not_queued');
 });
 return plan;
}

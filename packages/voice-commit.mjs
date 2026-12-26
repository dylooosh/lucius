import {planReply} from './conversation.mjs';

// Generate only after the change committed, using its new owner version. Never
// deliver pre-commit facts or let the acknowledgement perform a second mutation.
export async function refreshCommittedVoiceReply({db,auth,ownerId,key,message,intent,voiceSession,planner=planReply}){
 const owner=(await db.query('SELECT * FROM owners WHERE id=$1',[ownerId])).rows[0];
 const row=(await db.query("SELECT payload FROM outbox WHERE owner_id=$1 AND key=$2 AND channel='voice' AND state='queued'",[ownerId,key])).rows[0];
 if(!owner||!row)throw Error('missing_committed_voice_change');
 const plan=await planner({db,owner,auth,message,channel:'voice',voiceSession:{...voiceSession,phase:'after_commit'},committedChange:{type:intent.type,acknowledgement:row.payload.bubbles.join(' ')}});
 if(plan.intent)throw Error('unexpected_voice_mutation');
 await db.transaction(async tx=>{
  const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[ownerId])).rows[0];
  if(Number(current?.version)!==Number(owner.version))throw Error('stale_version');
  const updated=await tx.query("UPDATE outbox SET payload=$3 WHERE owner_id=$1 AND key=$2 AND channel='voice' AND state='queued' RETURNING id",[ownerId,key,{...row.payload,bubbles:[plan.reply]}]);
  if(!updated.rows.length)throw Error('voice_acknowledgement_not_queued');
 });
 return plan;
}

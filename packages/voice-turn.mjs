import {buildFinancialContext} from './conversation.mjs';
import {validateVoiceWording} from './voice-wording.mjs';
export async function appendVoiceFollowup(db,{ownerId,key}){
 const owner=(await db.query('SELECT * FROM owners WHERE id=$1',[ownerId])).rows[0];
 if(!owner||owner.settings.callsOptOut)return false;
 let built;try{built=await buildFinancialContext({db,owner,channel:'voice'});}catch(error){if(error.message==='stale_version')return false;throw error;}
 const question=built.questions[0];if(!question)return false;
 const text=question.text.replace(/\bLucius\b/g,'me');
 if(text.length>500)return false;
 validateVoiceWording(text);
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[ownerId])).rows[0];
  if(Number(current?.version)!==Number(owner.version))return false;
  const q=(await tx.query("SELECT id FROM questions WHERE owner_id=$1 AND id=$2 AND (state='open' OR (state='deferred' AND due_at<=now()))",[ownerId,question.id])).rows[0];
  if(!q)return false;
  const row=(await tx.query("SELECT payload FROM outbox WHERE owner_id=$1 AND key=$2 AND channel='voice' AND state='queued' FOR UPDATE",[ownerId,key])).rows[0];
  if(!row||!Array.isArray(row.payload.bubbles)||String(row.payload.bubbles[0]||'').length+text.length>700)return false;
  await tx.query('UPDATE outbox SET payload=$3 WHERE owner_id=$1 AND key=$2',[ownerId,key,{...row.payload,bubbles:[row.payload.bubbles[0],text],questionIds:[question.id]}]);
  return true;
 });
}

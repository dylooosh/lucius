import {randomUUID} from 'node:crypto';
import {committedAcknowledgement} from './reply-facts.mjs';

export function simpleReceipt(intent){
 return ['answer_question','annotate_transaction','annotate_transactions','acknowledge_event','acknowledge_events','defer_questions','close_purpose_question','stop_calls'].includes(intent?.type)&&!intent.guideline;
}

export function voiceReceipt(intent,key,version){
 const receipt=committedAcknowledgement(intent,{channel:'voice'});
 const session=key.match(/^reply:voice:([^:]+):\d+$/)?.[1];
 if(!session)return {bubbles:[receipt]};
 const entries=intent.entries||[intent];
 const paired=entries.length===2&&entries.every(e=>e.purpose==='pass_through');
 const text=paired?'I marked both payments as pass-through money. Neither counts toward your income or spending.':committedAcknowledgement(intent);
 return {bubbles:[paired?'Got it. I’ve marked both as pass-through money.':receipt],voiceReceipt:{session,version,text}};
}

// The receipt is created atomically with the ledger write. Never replay the
// write or an uncertain audio command. Only recover explicitly tagged receipts.
export async function recoverVoiceReceipts(db,owner){
 const missed=(await db.query(`SELECT o.id,o.payload->'voiceReceipt' AS receipt
 FROM outbox o JOIN call_sessions c ON c.owner_id=o.owner_id AND c.id=o.payload->'voiceReceipt'->>'session'
 WHERE o.owner_id=$1 AND o.channel='voice' AND o.key LIKE 'ack:voice:%' AND c.state='ended'
 AND (o.state IN ('queued','sending','uncertain') OR o.payload->>'interrupted'='true')
 AND NOT EXISTS(SELECT 1 FROM outbox r WHERE r.owner_id=o.owner_id AND r.key='operational:voice-receipt:'||o.id)`,[owner])).rows;
 for(const {id,receipt} of missed){
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4) ON CONFLICT DO NOTHING",[owner,randomUUID(),'operational:voice-receipt:'+id,{operational:true,bubbles:[receipt.text],savedVersion:receipt.version}]);
 }
 return missed.length;
}

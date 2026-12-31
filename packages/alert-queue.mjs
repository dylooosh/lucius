import {randomUUID,createHash} from 'node:crypto';
import {paymentName} from './transfers.mjs';
import {money} from './finance.mjs';
import {paymentAlertCandidates} from './alert-policy.mjs';
export const paymentRevision=tx=>createHash('sha256').update(JSON.stringify([tx.id,tx.amountCents,tx.date,tx.merchant||null,tx.kind,!!tx.pending,!!tx.removed])).digest('hex');

// Queueing is separate from delivery. Workers must recheck the current source,
// question, policy, quiet hours and call reservations immediately before acting.
export async function queuePaymentAlerts({db,owner,transactions,policy,sourceFresh,now=new Date().toISOString()}){
 if(policy?.enabled!==true||(!sourceFresh&&!transactions.some(t=>t.paymentSourceFresh))||!Number.isFinite(Date.parse(policy.activatedAt)))return {events:0,jobs:0};
 return db.transaction(async tx=>{
  await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
  // A question-suppression rule is not approval of future large payments.
  const expectedIds=[];
  const fresh=transactions.filter(t=>t.paymentSourceFresh??sourceFresh);
  const candidates=paymentAlertCandidates(fresh,policy,{sourceFresh:true,now,expectedIds}).sort((a,b)=>b.amountCents-a.amountCents);
  // Follow only explicit bank links. A posted amount or date can change.
  const links=new Map();
  for(const c of candidates){
   const t=fresh.find(x=>x.id===c.transactionId);
   if(!t.pendingId||t.pending)continue;
   const prior=fresh.find(x=>x.id===t.pendingId);
   if(!prior?.pending||prior.accountId!==t.accountId||prior.supersededBy!==t.id)continue;
   const earlier='payment-review:'+prior.id;
   const linked=(await tx.query('SELECT id FROM events WHERE owner_id=$1 AND id=ANY($2::text[])',[owner,[earlier,c.key]])).rows;
   if(linked.length===1&&linked[0].id===earlier){
    c.key=earlier;links.set(earlier,prior.id);
   }
  }
  let events=0,jobs=0,changed=false;
  const eligible=new Set(candidates.map(c=>c.transactionId));
  const existingEvents=(await tx.query("SELECT id,evidence FROM events WHERE owner_id=$1 AND status='open' AND evidence->>'kind'='payment_review'",[owner])).rows;
  for(const event of existingEvents){
   if(eligible.has(event.evidence.transactionId)||links.has(event.id))continue;
   if(!fresh.some(t=>t.id===event.evidence.transactionId)&&(!sourceFresh||transactions.some(t=>t.id===event.evidence.transactionId)))continue;
   const pair=transactions.find(t=>t.id===event.evidence.transactionId&&!t.removed&&!t.pending&&t.kind==='internal_transfer'&&t.classification?.source==='unique_owned_account_pair');
   if(pair){
    const text='Did you initiate the '+money(pair.amountCents)+' transfer between your accounts dated '+pair.date+'?';
    const update=await tx.query("UPDATE questions SET text=$3 WHERE owner_id=$1 AND event_id=$2 AND state IN ('open','deferred') AND text<>$3 RETURNING id",[owner,event.id,text]);
    if(update.rows.length){
     await tx.query("UPDATE jobs SET state='held',payload=payload||$3::jsonb WHERE owner_id=$1 AND payload->>'eventId'=$2 AND kind IN ('event_text','event_call') AND state='queued'",[owner,event.id,{heldReason:'matched_transfer'}]);
     await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->'alert'->>'eventId'=$2 AND state='queued'",[owner,event.id]);
     changed=true;await tx.query("UPDATE events SET evidence=evidence||$3::jsonb WHERE owner_id=$1 AND id=$2",[owner,event.id,{merchant:'transfer between linked accounts',classificationUnresolved:false}]);}
    continue;
   }
   // Only a successful current-source reconciliation can withdraw an alert.
   // Missing source coverage must never look like an answered question.
   await tx.query("UPDATE events SET status='resolved' WHERE owner_id=$1 AND id=$2",[owner,event.id]);
   await tx.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND event_id=$2 AND state IN ('open','deferred')",[owner,event.id]);
   await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND payload->>'eventId'=$2 AND kind IN ('event_text','event_call') AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,event.id]);
   await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->'alert'->>'eventId'=$2 AND state='queued'",[owner,event.id]);
   changed=true;
  }
  for(const candidate of candidates){
   const eventId=candidate.key,questionId='alert:'+(links.get(eventId)||candidate.transactionId);
   const existing=(await tx.query('SELECT status,evidence FROM events WHERE owner_id=$1 AND id=$2',[owner,eventId])).rows[0];
   if(existing&&existing.status!=='open')continue;
   const revision=paymentRevision(transactions.find(t=>t.id===candidate.transactionId));
   const evidence={kind:'payment_review',...candidate,merchant:paymentName(candidate.merchant),paymentRevision:revision,observedAt:now};
   const description=`${money(candidate.amountCents)} ${paymentName(candidate.merchant)||'payment'} on ${candidate.date}`;
   const wording=candidate.pending?'Do you recognize the pending charge of '+description+'?':'Was the '+description+' expected?';
   const inserted=await tx.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES($1,$2,$2,'important',$3) ON CONFLICT DO NOTHING RETURNING id",[owner,eventId,evidence]);
   if(inserted.rows.length){
    events++;
    await tx.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES($1,$2,$3,'open',$4) ON CONFLICT DO NOTHING",[owner,questionId,eventId,wording]);
   }
   if(existing&&existing.evidence.paymentRevision!==revision){
    await tx.query('UPDATE events SET evidence=$3 WHERE owner_id=$1 AND id=$2',[owner,eventId,evidence]);
    await tx.query("UPDATE questions SET text=$3 WHERE owner_id=$1 AND id=$2 AND state IN ('open','deferred')",[owner,questionId,wording]);
    await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->'alert'->>'eventId'=$2 AND state='queued'",[owner,eventId]);
    await tx.query("UPDATE jobs SET payload=payload||$3::jsonb WHERE owner_id=$1 AND payload->>'eventId'=$2 AND state='queued' AND kind IN ('event_text','event_call')",[owner,eventId,{transactionId:candidate.transactionId,priorityCents:candidate.amountCents}]);
    await tx.query("UPDATE jobs j SET state='queued',attempts=0,due_at=$3 WHERE owner_id=$1 AND key=$2 AND state='done' AND EXISTS(SELECT FROM outbox o WHERE o.owner_id=j.owner_id AND o.key=$4 AND o.state='cancelled' AND NOT EXISTS(SELECT FROM jsonb_array_elements(coalesce(o.payload->'bubbleDelivery'->'parts','[]'::jsonb)) p WHERE p->>'state'='sent'))",[owner,'event_text:'+eventId,candidate.dueAt,'alert:text:'+eventId]);
    await tx.query("UPDATE jobs SET payload=payload||$3::jsonb WHERE owner_id=$1 AND key=$2 AND state='queued'",[owner,'event_text:'+eventId,{transactionId:candidate.transactionId,priorityCents:candidate.amountCents}]);
    // A revision does not resend a completed alert or replay a call. The daily
    // report can explain the revised entry from its current canonical facts.
    changed=true;
   }
   const question=(await tx.query('SELECT state FROM questions WHERE owner_id=$1 AND id=$2',[owner,questionId])).rows[0];
   if(question?.state!=='open')continue;
   for(const kind of ['event_text',...(candidate.call?['event_call']:[])]){
    const row=await tx.query('INSERT INTO jobs(owner_id,id,key,kind,payload,question_id,due_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id',[owner,randomUUID(),kind+':'+eventId,kind,{eventId,transactionId:candidate.transactionId,priorityCents:candidate.amountCents},questionId,candidate.dueAt]);
    jobs+=row.rows.length;
   }
  }
  if(events||jobs||changed){
   await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner]);
   await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'queue_payment_alerts',$3,$4)",[randomUUID(),owner,now,{events,jobs}]);
  }
  return {events,jobs};
 });
}

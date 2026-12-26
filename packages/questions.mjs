import {paymentName} from './transfers.mjs';
import {localDate,money} from './finance.mjs';
const day=value=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);
const onboarding=[
 ['account-coverage','Are all the bank and credit-card accounts you want Lucius to track connected, or are any still missing?'],
 ['income','What are your confirmed next paycheck dates and take-home amounts? Your monthly allocation is a plan, not verified income.'],
 ['obligations','What are the due dates and required amounts for rent, your car payment, and upcoming credit-card payments?'],
 ['refund-policy','Should refunds reduce spending in the month the refund posts, or correct the original purchase month?'],
];
export async function ensureQuestions(db,owner,transactions,{now=new Date(),rules=[],inferCashFlow=false}={}){
 const date=localDate(now);
 for(const [key,text]of onboarding){
  if(inferCashFlow&&['income','obligations'].includes(key)){await db.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=$2 AND state IN ('open','deferred')",[owner,'onboarding:'+key]);continue;}
  await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES($1,$2,'open',$3) ON CONFLICT DO NOTHING",[owner,'onboarding:'+key,text]);
 }
 const settled=transactions.filter(t=>t.removed||t.pending||t.classification?.needsReview===false);
 if(settled.length)await db.transaction(async t=>{
  const ids=settled.map(x=>'purpose:'+x.id);
  await t.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=ANY($2::text[]) AND state IN ('open','deferred')",[owner,ids]);
  await t.query("UPDATE events SET status='resolved' WHERE owner_id=$1 AND id=ANY($2::text[]) AND status='open'",[owner,settled.map(x=>'classification:'+x.id)]);
  await t.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=ANY($2::text[]) AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,ids]);
 });
 for(const tx of transactions){
  if(tx.removed||tx.pending||!tx.classification?.needsReview||tx.amountCents===0||!tx.date.startsWith(date.slice(0,7)))continue;
  const suppressed=rules.some(r=>!r.revoked_at&&day(r.effective_date)<=date&&r.definition.action==='suppress_routine_questions'&&r.definition.merchant===tx.merchant);
  if(suppressed)continue;
  const eventId='classification:'+tx.id,questionId='purpose:'+tx.id;
  // Stable identities prevent a known purchase from resurfacing after a retry or restart.
  await db.transaction(async t=>{
   await t.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES($1,$2,$2,'review',$3) ON CONFLICT DO NOTHING",[owner,eventId,{transactionId:tx.id,kind:'classification_review'}]);
   await t.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES($1,$2,$3,'open',$4) ON CONFLICT(owner_id,id) DO UPDATE SET text=excluded.text WHERE questions.state IN ('open','deferred','suppressed')",[owner,questionId,eventId,tx.amountCents<0?`What was the ${money(-tx.amountCents)} credit from ${paymentName(tx.merchant)||'an unknown source'} on ${tx.date}: income, a refund, or a transfer?`:`What was the ${money(tx.amountCents)} ${paymentName(tx.merchant)||'payment'} on ${tx.date} for?`]);
   await t.query("UPDATE questions SET state='open' WHERE owner_id=$1 AND id=$2 AND state='suppressed'",[owner,questionId]);
   await t.query("UPDATE events SET status='open' WHERE owner_id=$1 AND id=$2 AND status='resolved'",[owner,eventId]);
  });
 }
 // Routine suppression does not change classification or suppress important/critical events.
 for(const r of rules.filter(r=>!r.revoked_at&&r.definition.action==='suppress_routine_questions'&&day(r.effective_date)<=date)){
  for(const tx of transactions.filter(t=>t.merchant===r.definition.merchant))await db.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=$2 AND state IN ('open','deferred')",[owner,'purpose:'+tx.id]);
 }
}

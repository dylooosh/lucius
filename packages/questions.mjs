import {localDate,money} from './finance.mjs';
const day=value=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);
const onboarding=[
 ['account-coverage','Are all the bank and credit-card accounts you want Lucius to track connected, or are any still missing?'],
 ['income','What are your confirmed next paycheck dates and take-home amounts? Your monthly allocation is a plan, not verified income.'],
 ['obligations','What are the due dates and required amounts for rent, your car payment, and upcoming credit-card payments?'],
 ['refund-policy','Should refunds reduce spending in the month the refund posts, or correct the original purchase month?'],
];
export async function ensureQuestions(db,owner,transactions,{now=new Date(),rules=[]}={}){
 const date=localDate(now);
 for(const [key,text]of onboarding)await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES($1,$2,'open',$3) ON CONFLICT DO NOTHING",[owner,'onboarding:'+key,text]);
 for(const tx of transactions){
  if(tx.removed||tx.pending||!tx.classification?.needsReview||tx.amountCents<=0||!tx.date.startsWith(date.slice(0,7)))continue;
  const suppressed=rules.some(r=>!r.revoked_at&&day(r.effective_date)<=date&&r.definition.action==='suppress_routine_questions'&&r.definition.merchant===tx.merchant);
  if(suppressed)continue;
  const eventId='classification:'+tx.id,questionId='purpose:'+tx.id;
  // Stable identities prevent a known purchase from resurfacing after a retry or restart.
  await db.transaction(async t=>{
   await t.query("INSERT INTO events(owner_id,id,logical_key,severity,evidence) VALUES($1,$2,$2,'review',$3) ON CONFLICT DO NOTHING",[owner,eventId,{transactionId:tx.id,kind:'classification_review'}]);
   await t.query("INSERT INTO questions(owner_id,id,event_id,state,text) VALUES($1,$2,$3,'open',$4) ON CONFLICT DO NOTHING",[owner,questionId,eventId,`What was the ${money(tx.amountCents)} ${tx.merchant||'payment'} on ${tx.date} for?`]);
   await t.query("UPDATE questions SET state='open' WHERE owner_id=$1 AND id=$2 AND state='suppressed'",[owner,questionId]);
  });
 }
 // Routine suppression does not change classification or suppress important/critical events.
 for(const r of rules.filter(r=>!r.revoked_at&&r.definition.action==='suppress_routine_questions'&&day(r.effective_date)<=date)){
  for(const tx of transactions.filter(t=>t.merchant===r.definition.merchant))await db.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=$2 AND state IN ('open','deferred')",[owner,'purpose:'+tx.id]);
 }
}

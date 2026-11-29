import {randomUUID} from 'node:crypto';
import {localDate,monthWindow} from './finance.mjs';
export async function budgetForDate(db,owner,date,{today=localDate(new Date())}={}){
 monthWindow(date);
 const active=(await db.query('SELECT amount_cents,version FROM budget_versions WHERE owner_id=$1 AND confirmed AND effective_date<=$2::date ORDER BY effective_date DESC,version DESC LIMIT 1',[owner.id,date])).rows[0];
 if(active)return {amountCents:Number(active.amount_cents),version:Number(active.version),applicable:true};
 const effective=owner.settings.spendingBudgetEffectiveDate;
 return {amountCents:owner.settings.spendingBudgetCents,version:null,applicable:effective?effective<=date:date.slice(0,7)===today.slice(0,7)};
}
export async function confirmBudget(db,{owner,id,expectedVersion}){
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion<0)throw Error('invalid_version');
 return db.transaction(async tx=>{
  const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[owner])).rows[0];
  if(!current)throw Error('unknown_owner');
  const proposal=(await tx.query('SELECT * FROM budget_versions WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,id])).rows[0];
  if(!proposal)throw Error('unknown_budget_proposal');
  if(proposal.confirmed)return {alreadyConfirmed:true,id};
  if(Number(current.version)!==expectedVersion)throw Error('stale_version');
  const version=expectedVersion+1;
  await tx.query('UPDATE budget_versions SET confirmed=true,version=$3 WHERE owner_id=$1 AND id=$2',[owner,id,version]);
  await tx.query('UPDATE owners SET version=$2 WHERE id=$1',[owner,version]);
  await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'confirm_budget',$3,$4)",[randomUUID(),owner,id,{version,effectiveDate:proposal.effective_date,amountCents:Number(proposal.amount_cents)}]);
  return {confirmed:true,id,version,effectiveDate:proposal.effective_date,amountCents:Number(proposal.amount_cents)};
 });
}

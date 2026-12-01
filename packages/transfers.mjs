// Pair only unique, provider-categorized movements between explicitly linked owned accounts.
export function matchOwnedTransfers(transactions,accounts,{excludedIds=[]}={}){
 const byAccount=new Map(accounts.map(a=>[a.id,a.coverage?.type||a.type]));
 const excluded=new Set(excludedIds);
 const eligible=transactions.filter(t=>{
  const category=t.raw?.personal_finance_category;
  return !excluded.has(t.id)&&!t.removed&&!t.pending&&t.currency==='USD'&&byAccount.has(t.accountId)&&['HIGH','VERY_HIGH'].includes(category?.confidence_level)&&(/(?:CREDIT_CARD_PAYMENT|ACCOUNT_TRANSFER|INTERNAL_TRANSFER|CAR_PAYMENT)$/.test(category?.detailed||'')||(t.amountCents<0&&byAccount.get(t.accountId)==='loan'&&category?.detailed==='LOAN_PAYMENTS_OTHER_PAYMENT'));
 });
 const outgoing=eligible.filter(t=>t.amountCents>0&&byAccount.get(t.accountId)==='depository');
 const incoming=eligible.filter(t=>t.amountCents<0&&['depository','credit','loan'].includes(byAccount.get(t.accountId)));
 const compatible=(a,b)=>a.accountId!==b.accountId&&a.amountCents===-b.amountCents&&Math.abs(Date.parse(a.date)-Date.parse(b.date))<=3*86400000&&(byAccount.get(b.accountId)!=='credit'||/CREDIT_CARD_PAYMENT$/.test(a.raw.personal_finance_category.detailed))&&(byAccount.get(b.accountId)!=='loan'||/CAR_PAYMENT$/.test(a.raw.personal_finance_category.detailed))&&(!/CAR_PAYMENT$/.test(a.raw.personal_finance_category.detailed)||byAccount.get(b.accountId)==='loan');
 const matched={};
 for(const a of outgoing){
  const choices=incoming.filter(b=>compatible(a,b));if(choices.length!==1)continue;
  const b=choices[0];if(outgoing.filter(other=>compatible(other,b)).length!==1)continue;
  const purpose=byAccount.get(b.accountId)==='credit'?'credit_card_payment':byAccount.get(b.accountId)==='loan'?'car_payment':'internal_transfer';matched[a.id]=purpose;matched[b.id]=purpose;
 }
 return matched;
}

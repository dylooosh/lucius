// Pair only unique, provider-categorized movements between explicitly linked owned accounts.
export function matchOwnedTransfers(transactions,accounts,{excludedIds=[]}={}){
 const byAccount=new Map(accounts.map(a=>[a.id,a.coverage?.type||a.type]));
 const excluded=new Set(excludedIds);
 const broad=transactions.filter(t=>!excluded.has(t.id)&&!t.removed&&!t.pending&&t.currency==='USD'&&byAccount.has(t.accountId));
 const high=t=>['HIGH','VERY_HIGH'].includes(t.raw?.personal_finance_category?.confidence_level);
 const eligible=transactions.filter(t=>{
  const category=t.raw?.personal_finance_category;
  return !excluded.has(t.id)&&!t.removed&&!t.pending&&t.currency==='USD'&&byAccount.has(t.accountId)&&['HIGH','VERY_HIGH'].includes(category?.confidence_level)&&(/(?:CREDIT_CARD_PAYMENT|ACCOUNT_TRANSFER|INTERNAL_TRANSFER|CAR_PAYMENT)$/.test(category?.detailed||'')||(t.amountCents<0&&byAccount.get(t.accountId)==='loan'&&category?.detailed==='LOAN_PAYMENTS_OTHER_PAYMENT'));
 });
 const outgoing=eligible.filter(t=>t.amountCents>0&&byAccount.get(t.accountId)==='depository');
 const incoming=eligible.filter(t=>t.amountCents<0&&['depository','credit','loan'].includes(byAccount.get(t.accountId)));
 const compatible=(a,b)=>a.accountId!==b.accountId&&a.amountCents===-b.amountCents&&Math.abs(Date.parse(a.date)-Date.parse(b.date))<=3*86400000&&(byAccount.get(b.accountId)!=='credit'||/CREDIT_CARD_PAYMENT$/.test(a.raw.personal_finance_category.detailed))&&(byAccount.get(b.accountId)!=='loan'||/CAR_PAYMENT$/.test(a.raw.personal_finance_category.detailed))&&(!/CAR_PAYMENT$/.test(a.raw.personal_finance_category.detailed)||byAccount.get(b.accountId)==='loan');
 const matched={};
 const pair=(a,b)=>a.amountCents>0&&a.amountCents===-b.amountCents&&a.accountId!==b.accountId&&(high(a)||high(b))&&reciprocal(a,b,accounts);
 for(const a of broad.filter(t=>t.amountCents>0&&/^online transfer to /i.test(t.merchant))){
  const possible=broad.filter(b=>pair(a,b));
  if(possible.length===1&&broad.filter(other=>pair(other,possible[0])).length===1)matched[a.id]=matched[possible[0].id]='internal_transfer';
 }
 for(const a of outgoing){
  if(matched[a.id])continue;
  const choices=incoming.filter(b=>!matched[b.id]&&compatible(a,b));if(choices.length!==1)continue;
  const b=choices[0];if(outgoing.filter(other=>compatible(other,b)).length!==1)continue;
  const purpose=byAccount.get(b.accountId)==='credit'?'credit_card_payment':byAccount.get(b.accountId)==='loan'?'car_payment':'internal_transfer';matched[a.id]=purpose;matched[b.id]=purpose;
 }
 return matched;
}
export function cleanLabel(a){return String(a?.label||'').replace(/[.\s*…-]*\d{3,}\s*$/,'').trim();}
export function paymentName(name){
 if(/\bAPPLE CASH SENT\b/i.test(name))return 'Apple Cash payment';
 if(/^ZELLE FROM /i.test(name))return 'Zelle from '+String(name).slice('ZELLE FROM '.length).split(/\s+(?:ON |REF|#)/i)[0].replace(/\b[A-Z]+/g,s=>s[0]+s.slice(1).toLowerCase()).replace(/\w*\d\w*/g,'').trim();
 if(/^apple cash bank xfer/i.test(name))return 'Apple Cash transfer';
 if(/^online transfer (to|from)\b/i.test(name))return 'bank transfer';
 return String(name||'').replace(/(?:\s+ON\s+\d+\/\d+)?\s+REF\s*#.*$/i,'').replace(/\b\w*\d{5,}\w*\b/g,'').trim();
}
function reciprocal(a,b,accounts){
 const [left,right]=[a,b].map(t=>accounts.find(x=>x.id===t.accountId));
 if(!left?.item_id||left.item_id!==right?.item_id||a.date!==b.date||left.coverage?.type!=='depository'||right.coverage?.type!=='depository')return false;
 return [[a,right,'TO'],[b,left,'FROM']].every(([t,other,dir])=>{
  const label=cleanLabel(other).toUpperCase(),memo=String(t.merchant).toUpperCase();
  return label.length>=5&&accounts.filter(x=>x.item_id===left.item_id&&cleanLabel(x).toUpperCase()===label).length===1&&memo.startsWith('ONLINE TRANSFER '+dir+' ')&&memo.includes(' '+label+' ')&&/ACCOUNT_TRANSFER$/.test(t.raw?.personal_finance_category?.detailed);
 });
}
export function carMovements(rows,accounts){
 const type=t=>accounts.find(a=>a.id===t.accountId)?.coverage?.type;
 const cars=rows.filter(t=>!t.pending&&!t.removed&&t.currency==='USD'&&t.kind==='car_payment');
 const credits=cars.filter(t=>type(t)==='loan'&&t.amountCents<0);
 const debits=cars.filter(t=>type(t)==='depository'&&t.amountCents>0);
 const candidates=[];
 for(const debit of debits){
  const near=credits.filter(c=>Math.abs(Date.parse(debit.date)-Date.parse(c.date))<=259200000);
  for(const [i,c] of near.entries()){
   if(-c.amountCents===debit.amountCents)candidates.push({debit,legs:[c]});
   for(const d of near.slice(i+1))if(c.accountId===d.accountId&&c.date===d.date&&-(c.amountCents+d.amountCents)===debit.amountCents)candidates.push({debit,legs:[c,d]});
  }
 }
 const unique=candidates.filter(x=>candidates.filter(y=>x.debit===y.debit||x.legs.some(c=>y.legs.includes(c))).length===1);
 return {debits,credits,unique};
}

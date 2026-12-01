import{transactionDescription}from'./transaction-analysis.mjs';
const validText=s=>typeof s==='string'&&s.trim().length>=2&&s.length<=100&&!/[\x00-\x1f]/.test(s);
export function validateReimbursementRule(intent){
 if(intent.paymentMethod!=='zelle'||!validText(intent.counterparty)||!Array.isArray(intent.merchantTokens)||!intent.merchantTokens.length||intent.merchantTokens.length>20||intent.merchantTokens.some(t=>!validText(t)))throw Error('invalid_reimbursement_rule');
}
export function matchReimbursementRules(transactions,rules){
 const matches={};
 for(const rule of rules.filter(r=>!r.revoked_at&&r.definition.action==='reimbursement_rule')){
  const d=rule.definition;validateReimbursementRule(d);
  for(const t of transactions){const desc=transactionDescription(t).toLowerCase();
   if(!t.removed&&!t.pending&&t.amountCents<0&&t.date>=String(rule.effective_date instanceof Date?rule.effective_date.toISOString():rule.effective_date).slice(0,10)&&/\bzelle\b/.test(desc)&&desc.includes(d.counterparty.toLowerCase())&&d.merchantTokens.some(token=>desc.includes(token.toLowerCase())))matches[t.id]=rule.id;
  }
 }
 return matches;
}

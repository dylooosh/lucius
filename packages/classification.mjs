// Provider category is evidence, never permission to infer an ambiguous purpose.
const everyday=new Set(['FOOD_AND_DRINK','GROCERIES','GENERAL_MERCHANDISE','GENERAL_SERVICES','ENTERTAINMENT','PERSONAL_CARE','MEDICAL','TRANSPORTATION','TRAVEL']);
export function classifyTransaction(tx,{confirmedPurposes={},matchedPurposes={},matchedRefunds={},matchedReimbursements={},accountTypes={},categoryOverrides={}}={}){
 if(Object.hasOwn(categoryOverrides,tx.id))tx={...tx,category:categoryOverrides[tx.id]};
 if(tx.amountCents===0)return {...tx,kind:'zero_amount',classification:{source:'zero_amount',confirmed:false,needsReview:false}};
 const purpose=Object.hasOwn(confirmedPurposes,tx.id)?confirmedPurposes[tx.id]:null;
 if(purpose){
  if(!['spending','refund','rent','car_payment','savings_transfer','pass_through','internal_transfer','credit_card_payment','income'].includes(purpose))throw Error('invalid_confirmed_purpose');
  return {...tx,kind:purpose,classification:{source:'owner',confirmed:true,needsReview:false}};
 }
 const matched=Object.hasOwn(matchedPurposes,tx.id)?matchedPurposes[tx.id]:null;
 if(matched){
  if(!['internal_transfer','credit_card_payment','car_payment'].includes(matched))throw Error('invalid_matched_purpose');
  return {...tx,kind:matched,classification:{source:'unique_owned_account_pair',confirmed:false,needsReview:false}};
 }
 if(Object.hasOwn(matchedRefunds,tx.id)&&tx.amountCents<0)return {...tx,kind:'refund',classification:{source:'unique_purchase_credit_pair',purchaseId:matchedRefunds[tx.id],confirmed:false,needsReview:false}};
 if(Object.hasOwn(matchedReimbursements,tx.id)&&tx.amountCents<0)return {...tx,kind:'refund',classification:{source:'owner_reimbursement_rule',ruleId:matchedReimbursements[tx.id],confirmed:false,needsReview:false}};
 const category=tx.raw?.personal_finance_category;
 const primary=category?.primary,detail=category?.detailed||'';
 const confident=['HIGH','VERY_HIGH'].includes(category?.confidence_level);
 const routineEvidence=['MEDIUM','HIGH','VERY_HIGH'].includes(category?.confidence_level);
 const ambiguous=/APPLE.?CASH|VENMO|CASH.?APP|ZELLE|PAYPAL/i.test(tx.merchant||'');
 if(confident&&!ambiguous){
  const evidence=kind=>({...tx,kind,classification:{source:'plaid_category',category:detail,confirmed:false,needsReview:false}});
  if(tx.amountCents<0&&primary==='INCOME'&&detail==='INCOME_SALARY')return evidence('income');
  if(tx.amountCents<0&&accountTypes[tx.accountId]==='credit'&&primary==='LOAN_PAYMENTS'&&detail==='LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')return evidence('credit_card_payment');
  if(tx.amountCents>0&&primary==='RENT_AND_UTILITIES'&&detail==='RENT_AND_UTILITIES_RENT')return evidence('rent');
  if(tx.amountCents>0&&primary==='LOAN_PAYMENTS'&&detail==='LOAN_PAYMENTS_CAR_PAYMENT')return evidence('car_payment');
  if(tx.amountCents>0&&primary==='BANK_FEES'&&/^BANK_FEES_/.test(detail))return evidence('spending');
  const utilities=['RENT_AND_UTILITIES_GAS_AND_ELECTRICITY','RENT_AND_UTILITIES_INTERNET_AND_CABLE','RENT_AND_UTILITIES_TELEPHONE','RENT_AND_UTILITIES_WATER','RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT'];
  if(tx.amountCents>0&&primary==='RENT_AND_UTILITIES'&&utilities.includes(detail))return evidence('spending');
 }
 if(routineEvidence&&!ambiguous&&everyday.has(primary)&&!/(?:^|_)(?:FEE|FEES|LOAN|TRANSFER|RENT|INTEREST|REIMBURSE)(?:_|$)/.test(detail)){
  // Negative inflows need a confirmed refund policy and linkage.
  if(tx.amountCents>0)return {...tx,kind:'spending',classification:{source:'plaid_category',category:detail,estimated:!confident,confirmed:false,needsReview:false}};
 }
 return {...tx,kind:'unclassified',classification:{source:'unresolved',category:detail,confirmed:false,needsReview:true}};
}
export function matchMerchantRefunds(transactions,{refundPolicy,confirmedPurposes={},accountTypes={}}={}){
 if(refundPolicy!=='posting_month')return {};
 const name=t=>String(t.merchant||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 const active=transactions.filter(t=>!t.removed&&!t.pending&&t.currency==='USD'&&accountTypes[t.accountId]==='credit'&&name(t)&&!/APPLE.?CASH|VENMO|CASH.?APP|ZELLE|PAYPAL/i.test(t.merchant||''));
 const purchases=active.filter(t=>t.amountCents>0&&classifyTransaction(t,{confirmedPurposes,accountTypes}).kind==='spending');
 const credits=active.filter(t=>t.amountCents<0&&!Object.hasOwn(confirmedPurposes,t.id)&&everyday.has(t.raw?.personal_finance_category?.primary)&&['HIGH','VERY_HIGH'].includes(t.raw?.personal_finance_category?.confidence_level));
 const matches=(charge,credit)=>charge.accountId===credit.accountId&&charge.amountCents===-credit.amountCents&&name(charge)===name(credit)&&Date.parse(credit.date)>=Date.parse(charge.date)&&Date.parse(credit.date)-Date.parse(charge.date)<=180*86400000;
 const result={};for(const credit of credits){const choices=purchases.filter(p=>matches(p,credit));if(choices.length===1&&credits.filter(c=>matches(choices[0],c)).length===1)result[credit.id]=choices[0].id;}
 return result;
}
export function classificationCoverage(transactions){
 const active=transactions.filter(t=>!t.removed&&!t.pending);
 const unresolved=active.filter(t=>!t.classification||t.classification.needsReview);
 return {posted:active.length,unresolved:unresolved.length,complete:unresolved.length===0};
}

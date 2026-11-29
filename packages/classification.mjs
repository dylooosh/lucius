// Provider category is evidence, never permission to infer an ambiguous purpose.
const everyday=new Set(['FOOD_AND_DRINK','GROCERIES','GENERAL_MERCHANDISE','GENERAL_SERVICES','ENTERTAINMENT','PERSONAL_CARE','MEDICAL','TRANSPORTATION','TRAVEL']);
export function classifyTransaction(tx,{confirmedPurposes={},matchedPurposes={}}={}){
 if(tx.amountCents===0)return {...tx,kind:'zero_amount',classification:{source:'zero_amount',confirmed:false,needsReview:false}};
 const purpose=confirmedPurposes[tx.id];
 if(purpose){
  if(!['spending','refund','rent','car_payment','savings_transfer','internal_transfer','credit_card_payment','income'].includes(purpose))throw Error('invalid_confirmed_purpose');
  return {...tx,kind:purpose,classification:{source:'owner',confirmed:true,needsReview:false}};
 }
 const matched=matchedPurposes[tx.id];
 if(matched){
  if(!['internal_transfer','credit_card_payment'].includes(matched))throw Error('invalid_matched_purpose');
  return {...tx,kind:matched,classification:{source:'unique_owned_account_pair',confirmed:false,needsReview:false}};
 }
 const category=tx.raw?.personal_finance_category;
 const primary=category?.primary,detail=category?.detailed||'';
 const confident=['HIGH','VERY_HIGH'].includes(category?.confidence_level);
 const ambiguous=/APPLE.?CASH|VENMO|CASH.?APP|ZELLE|PAYPAL/i.test(tx.merchant||'');
 if(confident&&!ambiguous&&everyday.has(primary)&&!/(?:^|_)(?:FEE|FEES|LOAN|TRANSFER|RENT|INTEREST|REIMBURSE)(?:_|$)/.test(detail)){
  // Negative inflows need a confirmed refund policy and linkage.
  if(tx.amountCents>0)return {...tx,kind:'spending',classification:{source:'plaid_category',category:detail,confirmed:false,needsReview:false}};
 }
 return {...tx,kind:'unclassified',classification:{source:'unresolved',category:detail,confirmed:false,needsReview:true}};
}
export function classificationCoverage(transactions){
 const active=transactions.filter(t=>!t.removed&&!t.pending);
 const unresolved=active.filter(t=>!t.classification||t.classification.needsReview);
 return {posted:active.length,unresolved:unresolved.length,complete:unresolved.length===0};
}

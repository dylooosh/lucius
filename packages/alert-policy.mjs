const excluded=new Set(['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']);
function excludedPayment(tx,policy){
 if(tx.classification?.source==='owner'&&tx.kind==='spending')return true;
 if(policy.excludedKinds.includes(tx.kind))return true;
 // A clearly categorized repayment can be excluded from purchase alerts while
 // its principal/interest accounting remains unresolved in the ledger.
 if(tx.classification?.source==='owner')return false;
 const category=tx.raw?.personal_finance_category;
 const repayment={LOAN_PAYMENTS_CAR_PAYMENT:'car_payment',LOAN_PAYMENTS_CREDIT_CARD_PAYMENT:'credit_card_payment'}[category?.detailed];
 return category?.primary==='LOAN_PAYMENTS'&&['HIGH','VERY_HIGH'].includes(category.confidence_level)&&policy.excludedKinds.includes(repayment);
}
export function validateAlertPolicy(policy){
 if(!policy||!Number.isSafeInteger(policy.textThresholdCents)||policy.textThresholdCents<0||!Number.isSafeInteger(policy.callThresholdCents)||policy.callThresholdCents<policy.textThresholdCents||policy.thresholdComparison!=='strictly_greater_than')throw Error('invalid_alert_thresholds');
 const q=policy.quietHours;
 if(q?.timeZone!=='America/Los_Angeles'||![q.startMinute,q.endMinute].every(n=>Number.isSafeInteger(n)&&n>=0&&n<1440)||q.startMinute===q.endMinute||policy.quietHoursBypass!==false)throw Error('invalid_alert_quiet_hours');
 if(!Array.isArray(policy.excludedKinds)||[...excluded].some(kind=>!policy.excludedKinds.includes(kind)))throw Error('missing_alert_exclusions');
 return policy;
}
export function alertQuietTime(now,policy){
 validateAlertPolicy(policy);
 const clock=new Intl.DateTimeFormat('en-US',{timeZone:policy.quietHours.timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const quiet=instant=>{
  const parts=Object.fromEntries(clock.formatToParts(new Date(instant)).map(p=>[p.type,p.value])),minute=Number(parts.hour)*60+Number(parts.minute),q=policy.quietHours;
  return q.startMinute<q.endMinute?minute>=q.startMinute&&minute<q.endMinute:minute>=q.startMinute||minute<q.endMinute;
 };
 if(!quiet(now))return {quiet:false,nextAllowedAt:new Date(now).toISOString()};
 let candidate=Math.floor(Date.parse(now)/60000)*60000+60000;
 // Walking UTC minutes handles skipped/repeated Pacific hours without guessing
 // which UTC offset applies at the next quiet-hours boundary.
 for(let n=0;n<26*60;n++,candidate+=60000)if(!quiet(candidate))return {quiet:true,nextAllowedAt:new Date(candidate).toISOString()};
 throw Error('quiet_hours_boundary_unavailable');
}
export function paymentAlertCandidates(transactions,policy,{sourceFresh=false,now=new Date().toISOString(),expectedIds=[],acknowledgedIds=[]}={}){
 if(policy?.enabled!==true)return [];
 validateAlertPolicy(policy);
 if(!sourceFresh||!Number.isFinite(Date.parse(policy.activatedAt)))return [];
 const omit=new Set([...expectedIds,...acknowledgedIds]),quiet=alertQuietTime(now,policy);
 return transactions.filter(tx=>typeof tx.id==='string'&&!omit.has(tx.id)&&!tx.removed&&!tx.knownAtBaseline&&!excludedPayment(tx,policy)&&['spending','unclassified'].includes(tx.kind)&&Number.isSafeInteger(tx.amountCents)&&tx.amountCents>policy.textThresholdCents&&Number.isFinite(Date.parse(tx.firstSeen))&&Date.parse(tx.firstSeen)>=Date.parse(policy.activatedAt)).map(tx=>({key:'payment-review:'+tx.id,transactionId:tx.id,pending:!!tx.pending,merchant:tx.merchant||null,date:tx.date,amountCents:tx.amountCents,classificationUnresolved:tx.kind==='unclassified',severity:'important',text:true,call:tx.amountCents>policy.callThresholdCents,dueAt:quiet.nextAllowedAt,heldForQuietHours:quiet.quiet}));
}
export function recheckAlertAction({event,question,policy,currentTransaction,sourceFresh=false,expected=false,now=new Date().toISOString(),callsOptOut=false,callsToday,callCap,lastCallAt=null,callCooldownMs}){
 if(policy?.enabled!==true)return {allowed:false,reason:'alerts_disabled'};
 validateAlertPolicy(policy);
 if(!event||event.status!=='open'||!question||question.state!=='open')return {allowed:false,reason:'resolved_or_deferred'};
 const tx=currentTransaction;
 if(tx&&tx.id!==event.evidence?.transactionId)return {allowed:false,reason:'wrong_transaction'};
 if(!sourceFresh||!tx)return {allowed:false,reason:'current_source_unavailable'};
 if(expected||excludedPayment(tx,policy)||tx.knownAtBaseline||!Number.isFinite(Date.parse(policy.activatedAt))||!Number.isFinite(Date.parse(tx.firstSeen))||Date.parse(tx.firstSeen)<Date.parse(policy.activatedAt)||tx.removed||!['spending','unclassified'].includes(tx.kind)||!Number.isSafeInteger(tx.amountCents)||tx.amountCents<=policy.textThresholdCents)return {allowed:false,reason:'payment_no_longer_eligible'};
 const quiet=alertQuietTime(now,policy);
 if(quiet.quiet)return {allowed:false,reason:'quiet_hours',retryAt:quiet.nextAllowedAt};
 const capacity=Number.isSafeInteger(callsToday)&&callsToday>=0&&Number.isSafeInteger(callCap)&&callCap>0&&callsToday<callCap;
 const cooldown=Number.isSafeInteger(callCooldownMs)&&callCooldownMs>=0&&(!lastCallAt||(Number.isFinite(Date.parse(lastCallAt))&&Date.parse(now)-Date.parse(lastCallAt)>=callCooldownMs));
 return {allowed:true,text:true,call:!callsOptOut&&tx.amountCents>policy.callThresholdCents&&capacity&&cooldown};
}

import{validateOwnerGuideline}from'./owner-guidelines.mjs';
import{validateCategory}from'./transaction-categories.mjs';
import{validateReimbursementRule}from'./reimbursement-rules.mjs';
import{validateSchedule}from'./cash-flow-schedules.mjs';
import{validateReminder}from'./reminders.mjs';
import { localDate,monthWindow,strictInstant } from './finance.mjs';
export function reportKey(kind, instant) {
  const date = localDate(instant);
  return kind === 'daily' ? `daily:${date}` : `month-end:${date.slice(0,7)}`;
}
export function planEvents(transactions, { thresholdCents, enabled, expectedIds = [], acknowledgedIds = [] }) {
  if (!enabled) return [];
  return transactions.filter(tx => !tx.removed && !tx.pending && !tx.knownAtBaseline && tx.kind === 'spending' && tx.amountCents >= thresholdCents && !expectedIds.includes(tx.id) && !acknowledgedIds.includes(tx.id))
    .map(tx=>({ key:`purchase:${tx.id}`, transactionId:tx.id, severity:'important', question:`Do you recognize this ${tx.amountCents} cent purchase?` }));
}
export function canDial({ consent, aiAvailable, quiet, allowQuietBypass, severity, questionState, callsToday, cap }) {
  return Boolean(consent && aiAvailable && questionState === 'open' && callsToday < cap && (!quiet || (severity === 'critical' && allowQuietBypass)));
}
export function validateIntent(intent, context) {
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) throw new Error('invalid_intent');
  const allowed = {
    close_purpose_question: ['type','questionId'],
    answer_question: ['type','questionId','answer','purpose','reimbursementGroupId','category','coverageComplete','refundPolicy'],
    annotate_transaction: ['type','transactionId','purpose','reimbursementGroupId','category','note'],
    annotate_transactions:['type','entries','guideline'],
    defer_questions: ['type','questionIds','until'],
    acknowledge_event: ['type','eventId'],
    acknowledge_events:['type','eventIds'],
    propose_budget: ['type','budgetCents','effectiveDate'],
    save_routine_rule: ['type','merchant','effectiveDate'],
    save_reimbursement_rule:['type','counterparty','paymentMethod','merchantTokens','effectiveDate','confirmed'],
    save_owner_guideline:['type','ruleId','scope','title','text','confirmed'],
    revoke_rule: ['type','ruleId'],
    confirm_available_balance:['type','accountId','availableCents','asOf','confirmed'],
    confirm_cash_flow_basis:['type','accountId','entries','balanceSnapshotId','includedInBalance','confirmed'],
    save_cash_flow:['type','id','entryType','accountId','label','date','amountCents','confirmed','includedInBalance','balanceSnapshotId'],
    delete_cash_flow:['type','id','entryType'],
    confirm_cash_flow_coverage:['type','accountIds','from','through','confirmed'],
    stop_calls: ['type'],
    create_reminder:['type','text','dueAt','timeConfirmed'],
    cancel_reminder:['type','reminderId'],
  };
  const keys=Object.hasOwn(allowed,intent.type)?allowed[intent.type]:null;
  if (!keys || Object.keys(intent).some(k=>!keys.includes(k))) throw new Error('unsupported_intent');
  if (context.version !== context.expectedVersion) throw new Error('stale_version');
  if(intent.reimbursementGroupId!==undefined&&(intent.purpose!=='refund'||typeof intent.reimbursementGroupId!=='string'||!intent.reimbursementGroupId.trim()))throw Error('invalid_repayment_group');
  if(intent.type==='save_owner_guideline')validateOwnerGuideline(intent,context);
  if(intent.type==='save_reimbursement_rule'){
    validateReimbursementRule(intent);monthWindow(intent.effectiveDate);
    if(intent.confirmed!==true||!context.merchants.some(m=>m?.toLowerCase().includes(intent.counterparty.toLowerCase())))throw Error('unconfirmed_reimbursement_rule');
  }
  if(intent.type==='annotate_transactions'){
    if(intent.guideline!==undefined){
     if(intent.guideline?.type!=='save_owner_guideline')throw Error('invalid_owner_guideline');
     validateIntent(intent.guideline,context);
    }
    if(!Array.isArray(intent.entries)||!intent.entries.length||intent.entries.length>20||new Set(intent.entries.map(e=>e?.transactionId)).size!==intent.entries.length)throw Error('invalid_transactions');
    for(const entry of intent.entries){
      if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['transactionId','purpose','reimbursementGroupId','category','note'].includes(k)))throw Error('invalid_transactions');
      validateIntent({type:'annotate_transaction',...entry},context);
    }
  }
  if(intent.type==='close_purpose_question'&&(!context.questionIds.includes(intent.questionId)||!intent.questionId?.startsWith('purpose:')))throw Error('invalid_question');
  if (intent.type === 'answer_question' && (!context.questionIds.includes(intent.questionId) || typeof intent.answer !== 'string' || !intent.answer.trim() || intent.answer.length>2000)) throw new Error('invalid_question');
  if(intent.category!==undefined){validateCategory(intent.category);if(!intent.purpose)throw Error('category_requires_transaction_purpose');}
  if(intent.note!==undefined&&(!['annotate_transaction'].includes(intent.type)||typeof intent.note!=='string'||intent.note.length>1500||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(intent.note)))throw Error('invalid_transaction_note');
  if (intent.purpose!==undefined && !['spending','refund','rent','car_payment','savings_transfer','pass_through','internal_transfer','credit_card_payment','income'].includes(intent.purpose)) throw new Error('invalid_purpose');
  if(intent.type==='answer_question'&&intent.questionId?.startsWith('purpose:')&&intent.purpose===undefined)throw Error('missing_classification_purpose');
  if(intent.refundPolicy!==undefined&&(intent.questionId!=='onboarding:refund-policy'||!['posting_month','original_month'].includes(intent.refundPolicy)))throw Error('invalid_refund_policy');
  if(intent.type==='answer_question'&&intent.questionId==='onboarding:refund-policy'&&intent.refundPolicy===undefined)throw Error('missing_refund_policy');
  if(intent.coverageComplete!==undefined&&(intent.questionId!=='onboarding:account-coverage'||typeof intent.coverageComplete!=='boolean'))throw Error('invalid_coverage_confirmation');
  if (intent.type==='save_routine_rule'){
    if(typeof intent.merchant!=='string'||!context.merchants?.includes(intent.merchant))throw Error('invalid_rule');
    try{monthWindow(intent.effectiveDate);}catch{throw Error('invalid_rule');}
  }
  if (intent.type==='revoke_rule' && !context.ruleIds?.includes(intent.ruleId)) throw new Error('invalid_rule');
  if (intent.type === 'annotate_transaction' && (!context.transactionIds.includes(intent.transactionId) || typeof intent.purpose !== 'string' || !intent.purpose.trim() || intent.purpose.length>300)) throw new Error('invalid_transaction');
  if(intent.type==='acknowledge_events'&&(!Array.isArray(intent.eventIds)||!intent.eventIds.length||intent.eventIds.length>50||new Set(intent.eventIds).size!==intent.eventIds.length||intent.eventIds.some(id=>!context.eventIds.includes(id))))throw Error('invalid_events');
  if (intent.type === 'acknowledge_event' && !context.eventIds.includes(intent.eventId)) throw new Error('invalid_event');
  if (intent.type === 'propose_budget' && (!Number.isSafeInteger(intent.budgetCents) || intent.budgetCents<0 || !/^\d{4}-\d{2}-01$/.test(intent.effectiveDate || ''))) throw new Error('invalid_budget');
  if (intent.type === 'defer_questions'){
    if(!Array.isArray(intent.questionIds)||!intent.questionIds.length||intent.questionIds.length>50||new Set(intent.questionIds).size!==intent.questionIds.length||intent.questionIds.some(id=>!context.questionIds.includes(id)))throw Error('invalid_deferral');
    try{strictInstant(intent.until);}catch{throw Error('invalid_deferral');}
  }
  if(intent.type==='propose_budget')monthWindow(intent.effectiveDate);
  if(intent.type==='create_reminder')validateReminder(intent);
  if(intent.type==='cancel_reminder'&&!context.reminderIds?.includes(intent.reminderId))throw Error('invalid_reminder_id');
  if(intent.type==='save_cash_flow')validateSchedule(intent);
  return intent;
}

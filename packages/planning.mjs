import{validateCategory}from'./transaction-categories.mjs';
import{validateSchedule}from'./cash-flow-schedules.mjs';
import{validateReminder}from'./reminders.mjs';
import { localDate,monthWindow } from './finance.mjs';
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
  const keys = {
    answer_question: ['type','questionId','answer','purpose','category','coverageComplete','refundPolicy'],
    annotate_transaction: ['type','transactionId','purpose','category'],
    defer_questions: ['type','questionIds','until'],
    acknowledge_event: ['type','eventId'],
    acknowledge_events:['type','eventIds'],
    propose_budget: ['type','budgetCents','effectiveDate'],
    save_routine_rule: ['type','merchant','effectiveDate'],
    revoke_rule: ['type','ruleId'],
    confirm_available_balance:['type','accountId','availableCents','asOf','confirmed'],
    confirm_cash_flow_basis:['type','accountId','entries','balanceSnapshotId','includedInBalance','confirmed'],
    save_cash_flow:['type','id','entryType','accountId','label','date','amountCents','confirmed','includedInBalance','balanceSnapshotId'],
    delete_cash_flow:['type','id','entryType'],
    confirm_cash_flow_coverage:['type','accountIds','from','through','confirmed'],
    stop_calls: ['type'],
    create_reminder:['type','text','dueAt','timeConfirmed'],
    cancel_reminder:['type','reminderId'],
  }[intent.type];
  if (!keys || Object.keys(intent).some(k=>!keys.includes(k))) throw new Error('unsupported_intent');
  if (context.version !== context.expectedVersion) throw new Error('stale_version');
  if (intent.type === 'answer_question' && (!context.questionIds.includes(intent.questionId) || typeof intent.answer !== 'string' || !intent.answer.trim() || intent.answer.length>2000)) throw new Error('invalid_question');
  if(intent.category!==undefined){validateCategory(intent.category);if(!intent.purpose)throw Error('category_requires_transaction_purpose');}
  if (intent.purpose!==undefined && !['spending','refund','rent','car_payment','savings_transfer','internal_transfer','credit_card_payment','income'].includes(intent.purpose)) throw new Error('invalid_purpose');
  if(intent.type==='answer_question'&&intent.questionId?.startsWith('purpose:')&&intent.purpose===undefined)throw Error('missing_classification_purpose');
  if(intent.refundPolicy!==undefined&&(intent.questionId!=='onboarding:refund-policy'||!['posting_month','original_month'].includes(intent.refundPolicy)))throw Error('invalid_refund_policy');
  if(intent.type==='answer_question'&&intent.questionId==='onboarding:refund-policy'&&intent.refundPolicy===undefined)throw Error('missing_refund_policy');
  if(intent.coverageComplete!==undefined&&(intent.questionId!=='onboarding:account-coverage'||typeof intent.coverageComplete!=='boolean'))throw Error('invalid_coverage_confirmation');
  if (intent.type==='save_routine_rule' && (typeof intent.merchant!=='string'||!context.merchants?.includes(intent.merchant)||!/^\d{4}-\d{2}-\d{2}$/.test(intent.effectiveDate||'')||Number.isNaN(Date.parse(intent.effectiveDate)))) throw new Error('invalid_rule');
  if (intent.type==='revoke_rule' && !context.ruleIds?.includes(intent.ruleId)) throw new Error('invalid_rule');
  if (intent.type === 'annotate_transaction' && (!context.transactionIds.includes(intent.transactionId) || typeof intent.purpose !== 'string' || !intent.purpose.trim() || intent.purpose.length>300)) throw new Error('invalid_transaction');
  if(intent.type==='acknowledge_events'&&(!Array.isArray(intent.eventIds)||!intent.eventIds.length||intent.eventIds.length>50||new Set(intent.eventIds).size!==intent.eventIds.length||intent.eventIds.some(id=>!context.eventIds.includes(id))))throw Error('invalid_events');
  if (intent.type === 'acknowledge_event' && !context.eventIds.includes(intent.eventId)) throw new Error('invalid_event');
  if (intent.type === 'propose_budget' && (!Number.isSafeInteger(intent.budgetCents) || intent.budgetCents<0 || !/^\d{4}-\d{2}-01$/.test(intent.effectiveDate || ''))) throw new Error('invalid_budget');
  if (intent.type === 'defer_questions' && (!Array.isArray(intent.questionIds) || !intent.questionIds.length || intent.questionIds.some(id=>!context.questionIds.includes(id)) || !Number.isFinite(Date.parse(intent.until)))) throw new Error('invalid_deferral');
  if(intent.type==='propose_budget')monthWindow(intent.effectiveDate);
  if(intent.type==='create_reminder')validateReminder(intent);
  if(intent.type==='cancel_reminder'&&!context.reminderIds?.includes(intent.reminderId))throw Error('invalid_reminder_id');
  if(intent.type==='save_cash_flow')validateSchedule(intent);
  return intent;
}

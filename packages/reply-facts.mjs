import{hasUncommittedCompletion,hasForbiddenFinancialAction}from'./completion-claims.mjs';
import {money} from './finance.mjs';
// Monetary prose is rendered from named ledger facts; model arithmetic is rejected.
export function replyFacts({allocation,facts,liabilities=[],balances=[]}) {
 const refs={};
 if(Number.isSafeInteger(facts.spentCents))refs.postedSubtotal=money(facts.spentCents);
 if(Number.isSafeInteger(facts.elapsedBps))refs.calendar=`${(facts.elapsedBps/100).toFixed(1)}%`;
 if(!facts.complete&&Number.isSafeInteger(facts.consumedBps)&&facts.budgetApplicable!==false)refs.postedConsumed=`${(facts.consumedBps/100).toFixed(1)}%`;
 if(!facts.complete&&facts.insights){
  for(const [index,entry]of facts.insights.rankedCategories.entries())refs['report.knownCategory.'+index]=money(entry.netCents);
  for(const [index,entry]of facts.insights.largestPurchases.entries())refs['report.knownPurchase.'+index]=money(entry.amountCents);
 }
 for(const balance of balances.filter(b=>!b.stale&&b.currency==='USD')){
  for(const [field,key]of [['availableCents','available'],['currentCents','current'],['limitCents','limit']])if(balance[field]!=null)refs['balance.'+balance.accountId+'.'+key]=money(balance[field]);
 }

 for(const liability of liabilities.filter(l=>!l.stale)){
  const prefix='liability.'+liability.accountId+'.';
  for(const [field,key]of [['minimumPaymentCents','minimum'],['statementBalanceCents','statementBalance'],['nextPaymentCents','nextPayment']])if(liability[field]!=null)refs[prefix+key]=money(liability[field]);
  if(liability.nextPaymentDueDate)refs[prefix+'dueDate']=liability.nextPaymentDueDate;
 }

 for(const [key,value] of Object.entries(allocation||{}))refs['allocation.'+key]=money(value);
 if(facts.budgetApplicable!==false)refs['budget']=money(facts.budgetCents);
 if(facts.complete){
  refs.spending=money(facts.spentCents);refs.remaining=money(facts.remainingCents);
  refs.consumed=facts.consumedBps===null?'unknown':`${(facts.consumedBps/100).toFixed(1)}%`;
  refs.calendar=`${(facts.elapsedBps/100).toFixed(1)}%`;
  const insights=facts.insights;
  if(insights){
   refs['report.budgetVariance']=money(insights.budgetVarianceCents);refs['report.budgetVarianceMagnitude']=money(Math.abs(insights.budgetVarianceCents));refs['report.paceDeviation']=money(insights.paceDeviationCents);
   for(const [index,entry]of insights.rankedCategories.entries())refs['report.category.'+index]=money(entry.netCents);
   for(const [index,entry]of insights.largestPurchases.entries()){
    refs['report.purchase.'+index]=money(entry.amountCents);
    if(entry.budgetShareBps!==null)refs['report.purchase.'+index+'.budgetShare']=`${(entry.budgetShareBps/100).toFixed(1)}%`;
   }
   if(insights.comparison.available){
    refs['report.previous.totalChange']=money(insights.comparison.totalChangeCents);
    refs['report.previous.totalChangeMagnitude']=money(Math.abs(insights.comparison.totalChangeCents));
    for(const [index,entry]of insights.comparison.categoryChanges.entries())refs['report.previous.categoryChange.'+index]=money(entry.changeCents);
   }
  }
 }
 return refs;
}
export function renderReply(template,refs,{intent=null,allowConversationQuestions=false,committedType=null,allowSavedReminderPromise=false}={}){
 if(typeof template!=='string'||!template.trim()||template.length>5000)throw Error('invalid_reply');
 if(hasForbiddenFinancialAction(template))throw Error('unsupported_financial_action_claim');
 if(/[$€£¥]|\b(?:dollars?|cents?|percent)\b|\d[\d.]*%/i.test(template))throw Error('unreferenced_financial_amount');
 const permitted={save_owner_guideline:['saved','recorded','updated'],revoke_rule:['revoked','removed','deleted'],confirm_available_balance:['saved','recorded'],confirm_cash_flow_basis:['recorded','updated'],save_cash_flow:['saved','recorded','updated'],answer_question:['saved','recorded','marked'],annotate_transaction:['saved','recorded','marked','updated'],annotate_transactions:['saved','recorded','marked','updated'],create_reminder:['saved','scheduled'],cancel_reminder:['cancelled','canceled'],defer_questions:['deferred'],save_reimbursement_rule:['saved','recorded'],save_routine_rule:['saved'],propose_budget:['saved']}[committedType]||[];
 const claims=permitted.reduce((value,verb)=>value.replace(new RegExp('\\b'+verb+'\\b','gi'),''),template);
 if(hasUncommittedCompletion(claims))throw Error('uncommitted_claim');
 const futureClaims=allowSavedReminderPromise&&committedType==='create_reminder'?template.replace(/\b(?:i['’]ll|i will|we['’]ll|we will)\s+remind\b/gi,''):template;
 if(/\b(?:i['’]ll|i will|we['’]ll|we will)\s+(?:remind|notify|call|text|message|send|check back|follow up)\b/i.test(futureClaims))throw Error('uncommitted_future_action');
 const questions=template.match(/\{\{question\.[^{}]+\}\}/g)||[];
 if(!allowConversationQuestions&&template.replace(/\{\{[^{}]+\}\}/g,'').includes('?'))throw Error('untracked_question');
 if(/[{}]/.test(template.replace(/\{\{([^{}]+)\}\}/g,'')))throw Error('invalid_fact_reference');
 const rendered=template.replace(/\{\{([^{}]+)\}\}/g,(_,key)=>{
  if(!Object.hasOwn(refs,key))throw Error('unknown_fact_reference');return refs[key];
 });
 return rendered;
}
export function committedAcknowledgement(intent,{channel='text'}={}){
 if(channel==='voice'&&['answer_question','annotate_transaction','annotate_transactions'].includes(intent.type))return "All right, I've got that.";
 return {
  close_purpose_question:"I'll leave that one there.",
  answer_question:'Saved your answer.',
  annotate_transaction:'Saved the transaction note.',
  annotate_transactions:'Saved those transaction notes.',
  defer_questions:'Deferred those questions. They remain unresolved.',
  acknowledge_event:'Acknowledged.',
  acknowledge_events:'Got it.',
  propose_budget:'Saved a budget proposal. It requires private confirmation before it takes effect.',
  save_routine_rule:'Saved the routine-question rule. Critical alerts are unaffected.',
  save_reimbursement_rule:'Saved that reimbursement pattern.',
  save_owner_guideline:'Saved that guideline for future conversations.',
  revoke_rule:'Revoked the rule.',
  stop_calls:'Calls are off.',
 }[intent.type]||'Saved.';
}

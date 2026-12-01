import {createHash} from 'node:crypto';
import {assertCents,money} from './finance.mjs';

export function activityFingerprint(transactions,facts){
 const ids=new Set(facts.transactionIds);
 const rows=transactions.filter(tx=>ids.has(tx.id)).map(tx=>[tx.id,tx.date,tx.amountCents,tx.kind,tx.category||'Uncategorized']).sort((a,b)=>a[0].localeCompare(b[0]));
 return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
export function dailyCheckIn(facts,previousReport=null){
 const requiredRefs=facts.complete?['spending','budget','remaining','calendar',...(facts.consumedBps===null?[]:['consumed'])]:[...(Number.isSafeInteger(facts.spentCents)?['postedSubtotal']:[]),...(facts.budgetApplicable!==false?['budget']:[]),...(Number.isSafeInteger(facts.consumedBps)&&facts.budgetApplicable!==false?['postedConsumed']:[]),...(Number.isSafeInteger(facts.elapsedBps)?['calendar']:[])];
 const pacing=facts.complete?(facts.remainingCents<0?'over_budget':facts.spentCents>facts.expectedCents?'ahead_of_calendar':'within_calendar'):'provisional';
 const result={requiredRefs,needsCoverageExplanation:!facts.complete,pacing,comparison:{available:false},communication:{repeatWarning:false,quietDayClaimAllowed:false}};
 const prior=previousReport?.facts;
 if(!facts.complete||!prior?.complete||prior.window?.start!==facts.window.start||prior.date>=facts.date||prior.budgetCents!==facts.budgetCents||prior.budgetVersion!==facts.budgetVersion||prior.refundPolicy!==facts.refundPolicy)return result;
 const spentChangeCents=assertCents(facts.spentCents-prior.spentCents),paceDeviationCents=assertCents(facts.spentCents-facts.expectedCents),priorDeviation=assertCents(prior.spentCents-prior.expectedCents);
 const priorPacing=prior.remainingCents<0?'over_budget':priorDeviation>0?'ahead_of_calendar':'within_calendar';
 const samePostedActivity=!!facts.postedActivityFingerprint&&facts.postedActivityFingerprint===prior.postedActivityFingerprint;
 result.comparison={available:true,basis:'previously_sent_daily_check_in',previousDate:prior.date,previousReportVersion:Number(previousReport.version),previousReportAsOf:previousReport.created_at,spentChangeCents,paceDeviationChangeCents:assertCents(paceDeviationCents-priorDeviation),samePostedActivity,pendingSubtotalChanged:facts.pendingCents!==prior.pendingCents,paceDirection:paceDeviationCents<priorDeviation?'improving':paceDeviationCents>priorDeviation?'worsening':'unchanged'};
 result.communication={repeatWarning:['over_budget','ahead_of_calendar'].includes(pacing)&&pacing===priorPacing&&paceDeviationCents<=priorDeviation,quietDayClaimAllowed:samePostedActivity&&facts.coverage.every(c=>c.providerUpdatedAt&&Date.parse(c.providerUpdatedAt)>=Date.parse(previousReport.created_at))};
 return result;
}
export function validateDailyCheckIn(templates,contract){
 const used=new Set(templates.flatMap(text=>[...text.matchAll(/\{\{([^{}]+)\}\}/g)].map(match=>match[1])));
 if(contract.requiredRefs.some(ref=>!used.has(ref)))throw Error('daily_summary_missing_required_fact');
}
export function dailyFactRefs(contract){
 if(!contract.comparison.available)return {};
 const c=contract.comparison;
 return {'daily.spendingChange':money(c.spentChangeCents),'daily.spendingChangeMagnitude':money(Math.abs(c.spentChangeCents)),'daily.paceChange':money(c.paceDeviationChangeCents),'daily.paceChangeMagnitude':money(Math.abs(c.paceDeviationChangeCents))};
}

import{createHash}from'node:crypto';
import{localDate,money}from'./finance.mjs';
const day=86400000,add=(date,n)=>new Date(Date.parse(date+'T00:00Z')+n*day).toISOString().slice(0,10);
const median=values=>{const a=[...values].sort((a,b)=>a-b);return Math.round((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2);};
function typicalAmount(rows,entryType){
 const amounts=rows.map(r=>r.amountCents),historicalMedianCents=median(amounts);
 if(entryType==='income'&&rows.length>=6){
  const recent=amounts.slice(-3),previous=median(amounts.slice(0,-3)),current=median(recent);
  if(current>0&&Math.max(...recent)-Math.min(...recent)<=current*.1&&Math.abs(current-previous)>previous*.15)
   return{amountCents:current,amountBasis:'recent_stable_payroll',amountObservations:3,historicalMedianCents};
 }
 return{amountCents:historicalMedianCents,amountBasis:'historical_median',amountObservations:rows.length,historicalMedianCents};
}
const distance=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/day);
const normalized=value=>String(value||'').toUpperCase().replace(/\d+/g,'#').replace(/[^A-Z#]+/g,' ').trim();
const monthDate=(date,offset,dateOfMonth)=>{const d=new Date(date+'T00:00Z');d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+offset);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),Math.min(last,dateOfMonth))).toISOString().slice(0,10);};
const valid=tx=>Number.isSafeInteger(tx.amountCents)&&tx.amountCents!==0&&/^\d{4}-\d{2}-\d{2}$/.test(tx.date||'');
export function inferRecurringFlows({transactions,accounts,now=new Date().toISOString(),lookbackDays=180}){
 const today=localDate(now),from=add(today,-lookbackDays),checking=new Set(accounts.filter(a=>a.coverage.type==='depository'&&a.coverage.subtype==='checking'&&a.coverage.providerPresent!==false).map(a=>a.id)),groups=new Map();
 for(const tx of transactions){
  if(!checking.has(tx.accountId)||tx.removed||tx.pending||!valid(tx)||tx.currency&&tx.currency!=='USD'||tx.date<from||tx.date>today)continue;
  const detail=tx.raw?.personal_finance_category?.detailed||'';
  // Never promote an incoming transfer, refund or card payoff into salary.
  const payrollMemo=/\b(?:PAYROLL|PAYCHEX|PAYCOR|SALARY)\b/i.test((tx.merchant||'')+' '+(tx.raw?.name||''))&&!/ZELLE|VENMO|CASH.?APP|PAYPAL|APPLE.?CASH/i.test((tx.merchant||'')+' '+(tx.raw?.name||''));
  const income=tx.amountCents<0&&(tx.kind==='income'||(detail==='INCOME_SALARY'||payrollMemo)&&!['pass_through','internal_transfer','credit_card_payment','refund'].includes(tx.kind));
  if(tx.amountCents<0&&!income)continue;
  const merchant=normalized(tx.merchant);if(!merchant)continue;
  const key=tx.accountId+'|'+(income?'income':'obligation')+'|'+merchant;
  if(!groups.has(key))groups.set(key,{key,accountId:tx.accountId,label:tx.merchant,entryType:income?'income':'obligation',rows:[],knownBill:['rent','car_payment','credit_card_payment'].includes(tx.kind)||/^LOAN_PAYMENTS_|^RENT_AND_UTILITIES_/.test(detail)});
  groups.get(key).rows.push(tx);
 }
 const patterns=[];
 for(const group of groups.values()){
  const byDate=new Map();for(const tx of group.rows){if(!byDate.has(tx.date))byDate.set(tx.date,{date:tx.date,amountCents:0,ids:[]});const r=byDate.get(tx.date);r.amountCents+=Math.abs(tx.amountCents);r.ids.push(tx.id);}
  const rows=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));if(rows.length<2)continue;
  const gaps=rows.slice(1).map((r,i)=>distance(r.date,rows[i].date)),interval=median(gaps),amounts=rows.map(r=>r.amountCents),typical=median(amounts),last=rows.at(-1),days=rows.map(r=>Number(r.date.slice(8))),early=days.filter(d=>d>=10&&d<=20),late=days.filter(d=>d>=24),stable=gaps.every(g=>Math.abs(g-interval)<=Math.max(3,interval*.18));
  let cadence=null,anchors=null;
  if(group.entryType==='income'&&early.length>=2&&late.length>=2&&early.length+late.length===rows.length&&Math.max(...early)-Math.min(...early)<=4&&Math.max(...late)-Math.min(...late)<=4&&gaps.every(g=>g>=10&&g<=21)){cadence='semimonthly';anchors=[median(early),median(late)];}
  else if(interval>=26&&interval<=35&&gaps.every(g=>g>=25&&g<=36))cadence='monthly';
  else if(group.entryType==='income'&&stable&&interval>=6&&interval<=8)cadence='weekly';
  else if(group.entryType==='income'&&stable&&interval>=12&&interval<=16)cadence='roughly_fortnightly';
  if(!cadence)continue;
  // Repeated shopping at a merchant is not automatically a recurring bill.
  if(group.entryType==='obligation'&&(!group.knownBill&&(rows.length<3||cadence!=='monthly'||Math.max(...amounts)-Math.min(...amounts)>typical*.2)))continue;
  const overdue=distance(today,last.date)>interval+7;
  if(overdue)continue;
  const id='inferred:'+createHash('sha256').update(group.key).digest('hex').slice(0,20);
  patterns.push({id,accountId:group.accountId,label:group.label,entryType:group.entryType,cadence,anchors,intervalDays:interval,...typicalAmount(rows,group.entryType),minimumCents:Math.min(...amounts),maximumCents:Math.max(...amounts),lastDate:last.date,dayOfMonth:median(days),dateUncertaintyDays:Math.max(2,Math.min(5,Math.max(...gaps.map(g=>Math.abs(g-interval))))),confidence:rows.length>=(group.entryType==='income'?4:3)?'high':'low',observations:rows.length,evidenceTransactionIds:rows.flatMap(r=>r.ids),source:'observed_transaction_pattern',estimated:true,confirmed:false});
 }
 return {patterns:patterns.sort((a,b)=>a.id.localeCompare(b.id)).map((p,i)=>({...p,factRefs:{typical:'recurrence.'+i+'.typical',minimum:'recurrence.'+i+'.minimum',maximum:'recurrence.'+i+'.maximum',range:'recurrence.'+i+'.range'}})),asOf:now,historyFrom:from,basis:'observed_patterns_not_payment_instructions',unmodeled:'Unseen bills, discretionary spending and changes in payroll are not fully modeled.'};
}
export function projectTimeline({balanceCents,flows,from,through,transferCents=0,transferDate=from}){
 const events=flows.filter(e=>e.date>=from&&e.date<=through).map(e=>({...e,deltaCents:e.entryType==='income'?e.amountCents:-e.amountCents}));
 if(transferCents)events.push({id:'scenario-transfer',date:transferDate,deltaCents:-transferCents,entryType:'hypothetical_transfer'});
 events.sort((a,b)=>a.date.localeCompare(b.date)||(a.deltaCents>0)-(b.deltaCents>0)||a.id.localeCompare(b.id));
 let availableCents=balanceCents,lowestCents=balanceCents,lowestDate=from;const timeline=[];
 for(const event of events){availableCents+=event.deltaCents;if(!Number.isSafeInteger(availableCents))throw Error('invalid_estimated_balance');if(availableCents<lowestCents){lowestCents=availableCents;lowestDate=event.date;}timeline.push({...event,availableCents});}
 return{availableCents,lowestCents,lowestDate,timeline};
}
export function inferredCashFlow({learning,accounts,balances,transactions,now=new Date().toISOString(),horizonDays=31}){
 const today=localDate(now),through=add(today,horizonDays),results=[];
 for(const account of accounts.filter(a=>a.coverage.type==='depository'&&a.coverage.subtype==='checking')){
  const base={accountId:account.id,label:account.label,certain:false,estimated:true,usable:false,reason:null};
  const balance=balances.find(b=>b.accountId===account.id),available=balance?.availableCents,current=balance?.currentCents;
  const starting=Number.isSafeInteger(available)?available:current;
  if(!balance||balance.stale||account.coverage.providerPresent===false||balance.currency!=='USD'||!Number.isSafeInteger(starting)){results.push({...base,reason:'cached_balance_unavailable'});continue;}
  const patterns=learning.patterns.filter(p=>p.accountId===account.id),flows=[];
  for(const pattern of patterns){
   let dates=[];
   if(pattern.cadence==='semimonthly'){for(let m=0;m<=2;m++)for(const anchor of pattern.anchors)dates.push(monthDate(today,m,anchor));}
   else if(pattern.cadence==='monthly'){for(let m=1;m<=3;m++)dates.push(monthDate(pattern.lastDate,m,Number(pattern.lastDate.slice(8))));}
   else{for(let i=1;i<=8;i++)dates.push(add(pattern.lastDate,i*pattern.intervalDays));}
   for(const date of [...new Set(dates)].filter(d=>d>=today&&d<=through&&d>pattern.lastDate)){
    const earliest=add(date,-pattern.dateUncertaintyDays),latest=add(date,pattern.dateUncertaintyDays);
    const pending=transactions.some(t=>t.pending&&!t.removed&&t.accountId===account.id&&valid(t)&&normalized(t.merchant)===normalized(pattern.label)&&Math.sign(t.amountCents)===(pattern.entryType==='income'?-1:1)&&t.date>=earliest&&t.date<=latest&&Math.abs(Math.abs(t.amountCents)-pattern.amountCents)<=Math.max(100,pattern.amountCents*.2));
    if(pending)continue;
    flows.push({id:pattern.id+':'+date,patternId:pattern.id,label:pattern.label,entryType:pattern.entryType,date,earliest:earliest<today?today:earliest,latest,amountCents:pattern.amountCents,minimumCents:pattern.minimumCents,maximumCents:pattern.maximumCents,estimated:true,confirmed:false,confidence:pattern.confidence});
   }
  }
  if(!flows.length){results.push({...base,reason:'insufficient_recurring_history'});continue;}
  const pendingDebits=Number.isSafeInteger(available)?0:transactions.filter(t=>t.accountId===account.id&&t.pending&&!t.removed&&Number.isSafeInteger(t.amountCents)&&t.amountCents>0).reduce((n,t)=>n+t.amountCents,0);
  const pessimistic=flows.map(f=>({...f,date:f.entryType==='income'?f.latest:f.earliest,amountCents:f.entryType==='income'?f.minimumCents:f.maximumCents}));
  const optimistic=flows.map(f=>({...f,date:f.entryType==='income'?f.earliest:f.latest,amountCents:f.entryType==='income'?f.maximumCents:f.minimumCents}));
  const central=projectTimeline({balanceCents:starting,flows,from:today,through}),low=projectTimeline({balanceCents:starting-pendingDebits,flows:pessimistic,from:today,through}),high=projectTimeline({balanceCents:starting,flows:optimistic,from:today,through});
  results.push({...base,...central,usable:true,from:today,through,balanceSnapshotId:balance.snapshotId,balanceObservedAt:balance.observedAt,balanceProviderUpdatedAt:balance.providerUpdatedAt||null,basis:Number.isSafeInteger(available)?'estimated_recurring_cached_available_balance':'estimated_recurring_cached_current_balance',confidence:patterns.some(p=>p.entryType==='income')&&flows.every(f=>f.confidence==='high')?'high':'low',pessimisticLowestCents:low.lowestCents,pessimisticLowestDate:low.lowestDate,optimisticLowestCents:high.lowestCents,shortfall:low.lowestCents<0,estimatedInputs:{startingBalanceCents:starting,pendingDebitAllowanceCents:pendingDebits,flows,pessimistic,optimistic},scope:'Observed recurring cash flows only; positive projections are not spending allowances.'});
 }
 return results;
}
export function recurrenceRefs(learning){const refs={};for(const p of learning.patterns){const key='recurrence.'+p.id;refs[key+'.typical']=money(p.amountCents);refs[key+'.minimum']=money(p.minimumCents);refs[key+'.maximum']=money(p.maximumCents);if(p.factRefs){refs[p.factRefs.typical]=money(p.amountCents);refs[p.factRefs.minimum]=money(p.minimumCents);refs[p.factRefs.maximum]=money(p.maximumCents);refs[p.factRefs.range]=money(p.minimumCents)+'–'+money(p.maximumCents);}}return refs;}

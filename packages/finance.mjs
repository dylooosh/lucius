export const ZONE = 'America/Los_Angeles';
export function localDate(instant) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(instant));
}
export function cents(decimal) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(decimal));
  if (!match) throw new Error('invalid_money');
  const value = Number(match[2]) * 100 + Number((match[3] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(value)) throw new Error('unsafe_money');
  return match[1] ? -value : value;
}
export function assertCents(value) {
  if (!Number.isSafeInteger(value)) throw new Error('invalid_cents');
  return value;
}
export function money(value) { return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(assertCents(value)/100); }
export function categoryAmount(categories,key){return Object.hasOwn(categories||{},key)?assertCents(categories[key]):0;}
export function monthWindow(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('invalid_date');
  const [year, month, day] = date.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > days) throw new Error('invalid_date');
  const next = month === 12 ? `${year+1}-01` : `${year}-${String(month+1).padStart(2,'0')}`;
  return { start: `${date.slice(0,7)}-01`, end: `${next}-01`, days, day };
}
export function previousMonth(date) {
  monthWindow(date);
  const [y,m] = date.split('-').map(Number);
  return monthWindow(`${m === 1 ? y-1 : y}-${String(m === 1 ? 12 : m-1).padStart(2,'0')}-01`);
}
export function strictInstant(value){
  if(typeof value!=='string')throw Error('invalid_timestamp');
  const parts=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-](\d{2}):(\d{2}))$/i.exec(value);
  if(!parts)throw Error('invalid_timestamp');monthWindow(parts[1]);
  if(Number(parts[2])>23||Number(parts[3])>59||Number(parts[4]||0)>59||Number(parts[6]||0)>14||Number(parts[7]||0)>59||Number(parts[6]||0)===14&&Number(parts[7]||0)!==0)throw Error('invalid_timestamp');
  const parsed=Date.parse(value);if(!Number.isFinite(parsed))throw Error('invalid_timestamp');return parsed;
}
export function reconcile(existing, delta, { baseline = false, observedAt }) {
  // Pure staged application: caller commits the result and cursor together.
  const map = new Map(existing.map(tx => [tx.id, structuredClone(tx)]));
  for (const tx of [...delta.added, ...delta.modified]) {
    assertCents(tx.amountCents);
    monthWindow(tx.date);
    if (tx.currency !== 'USD') throw new Error('unsupported_currency');
    const old = map.get(tx.id);
    const pending = tx.pendingId ? map.get(tx.pendingId) : undefined;
    if (pending) map.set(pending.id, { ...pending, removed: true, supersededBy: tx.id });
    map.set(tx.id, { ...tx, firstSeen: old?.firstSeen ?? pending?.firstSeen ?? observedAt,
      knownAtBaseline: old?.knownAtBaseline ?? pending?.knownAtBaseline ?? baseline, removed: false });
  }
  for (const id of delta.removed) {
    const tx = map.get(id);
    if (tx) map.set(id, { ...tx, removed: true });
  }
  return [...map.values()];
}
export function snapshot({ transactions, budgetCents, date, coverage, watermark }) {
  assertCents(budgetCents);
  if (budgetCents < 0) throw new Error('negative_budget');
  const window = monthWindow(date);
  const active = transactions.filter(tx => !tx.removed);
  const included = active.filter(tx => !tx.pending && tx.date >= window.start && tx.date < window.end && ['spending','refund'].includes(tx.kind));
  const spentCents = included.reduce((sum, tx) => assertCents(sum + assertCents(tx.amountCents)), 0);
  const categoryTotals = new Map();
  for (const tx of included){const category=tx.category||'Uncategorized';categoryTotals.set(category,assertCents((categoryTotals.get(category)||0)+tx.amountCents));}
  const categories=Object.fromEntries(categoryTotals);
  const complete = coverage.length > 0 && coverage.every(x => x.initialized && !x.error && x.ingestedAt && x.providerUpdatedAt && !x.stale);
  const newPurchases = active.filter(tx => !tx.pending && tx.kind === 'spending' && !tx.knownAtBaseline && tx.firstSeen > watermark);
  return { date, window, budgetCents, spentCents, remainingCents: budgetCents-spentCents,
    consumedBps: budgetCents === 0 ? null : Math.round(spentCents * 10000 / budgetCents),
    // Pace uses elapsed whole local days at a daily closing report.
    elapsedBps: Math.round(window.day * 10000 / window.days),
    expectedCents: Math.round(budgetCents * window.day / window.days),
    categories, transactionIds: included.map(tx=>tx.id), coverage, complete,
    pendingCents: active.filter(tx => tx.pending && tx.kind === 'spending' && tx.date >= window.start && tx.date < window.end).reduce((s,tx)=>s+tx.amountCents,0),
    newPurchases: newPurchases.map(tx=>({id:tx.id, date:tx.date, discoveredAt:tx.firstSeen, olderPurchase:tx.date < date})),
    watermark };
}
export function renderDaily(facts, questions = []) {
  const bubbles = [facts.complete ? `${money(facts.spentCents)} posted spending against ${money(facts.budgetCents)}; ${money(facts.remainingCents)} remaining. ${facts.consumedBps === null ? 'No positive budget is set.' : `${(facts.consumedBps/100).toFixed(1)}% consumed; ${(facts.elapsedBps/100).toFixed(1)}% of the calendar month elapsed.`}` : `Reconciliation is incomplete. Known posted spending subtotal: ${money(facts.spentCents)}. A reliable total and remaining budget are unavailable.`];
  if (facts.complete && facts.newPurchases.length === 0) bubbles.push(`No new purchases discovered since ${facts.watermark}.`);
  bubbles.push(questions.length ? questions.map(q=>q.text).join('\n') : 'No questions today.');
  return bubbles;
}
export function forecast({ balanceCents, balanceKnown, balanceDate, coverageConfirmed=false, obligations, income, through, proposedTransferCents=0, proposedTransferDate=balanceDate }) {
  if(!balanceKnown||!coverageConfirmed)return {certain:false,reason:'missing_balance_or_schedule_coverage'};
  try{monthWindow(balanceDate);monthWindow(through);monthWindow(proposedTransferDate);}catch{return {certain:false,reason:'missing_or_invalid_date'};}
  if(through<balanceDate||proposedTransferDate<balanceDate||proposedTransferDate>through)return {certain:false,reason:'invalid_forecast_window'};
  assertCents(balanceCents);assertCents(proposedTransferCents);
  if(proposedTransferCents<0)throw Error('negative_transfer');
  const events=[];
  for(const [kind,entries]of [['obligation',obligations],['income',income]]){
    if(!Array.isArray(entries))return {certain:false,reason:'missing_schedule'};
    const seen=new Set();
    for(const entry of entries){
      try{monthWindow(entry.date);}catch{return {certain:false,reason:'missing_or_invalid_payment_date'};}
      if(entry.date<balanceDate||entry.date>through)continue;
      if(!entry.confirmed||!entry.id||seen.has(entry.id)||typeof entry.includedInBalance!=='boolean'||!Number.isSafeInteger(entry.amountCents)||entry.amountCents<0)return {certain:false,reason:'unconfirmed_or_ambiguous_payment'};
      seen.add(entry.id);
      if(!entry.includedInBalance)events.push({date:entry.date,id:entry.id,kind,deltaCents:kind==='income'?entry.amountCents:-entry.amountCents});
    }
  }
  // Unknown intraday ordering must never let a later paycheck hide an earlier
  // debit. The proposed transfer is advice only, represented in a second path.
  if(proposedTransferCents)events.push({date:proposedTransferDate,id:'scenario-transfer',kind:'proposed_transfer',deltaCents:-proposedTransferCents});
  events.sort((a,b)=>a.date.localeCompare(b.date)||(a.deltaCents>0)-(b.deltaCents>0)||a.id.localeCompare(b.id));
  let availableCents=balanceCents,afterTransferCents=balanceCents,lowestCents=balanceCents,lowestAfterTransferCents=balanceCents,lowestDate=balanceDate,lowestAfterTransferDate=balanceDate;
  const timeline=[];
  for(const event of events){
    if(event.kind!=='proposed_transfer')availableCents=assertCents(availableCents+event.deltaCents);
    afterTransferCents=assertCents(afterTransferCents+event.deltaCents);
    if(availableCents<lowestCents){lowestCents=availableCents;lowestDate=event.date;}
    if(afterTransferCents<lowestAfterTransferCents){lowestAfterTransferCents=afterTransferCents;lowestAfterTransferDate=event.date;}
    timeline.push({...event,availableCents,afterTransferCents});
  }
  return {certain:true,availableCents,afterTransferCents,lowestCents,lowestDate,lowestAfterTransferCents,lowestAfterTransferDate,ordering:'debits_before_income_on_same_day',timeline};
}

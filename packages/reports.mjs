import { randomUUID } from 'node:crypto';
import { previousMonth, snapshot, money, localDate } from './finance.mjs';
const clockParts = instant => Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
export async function scheduleReports(ledger, owner, instant, { dailyHour=19, monthEndHour=9, enabled=false }={}) {
  if (!enabled) return [];
  const now=clockParts(instant), date=localDate(instant), keys=[];
  if (Number(now.hour)>=dailyHour) {
    const key=`daily:${date}`;
    await ledger.enqueue(owner,key,'daily',{date},instant);keys.push(key);
  }
  if (now.day==='01' && Number(now.hour)>=monthEndHour) {
    const window=previousMonth(date), key=`month-end:${window.start.slice(0,7)}`;
    await ledger.enqueue(owner,key,'month-end',{window},instant);keys.push(key);
  }
  return keys;
}
export function monthEndFacts(input) {
  const window=previousMonth(input.date);
  const closedDate=new Date(Date.UTC(Number(window.end.slice(0,4)),Number(window.end.slice(5,7))-1,0)).toISOString().slice(0,10);
  const facts=snapshot({...input,date:closedDate});
  const rankedCategories=Object.entries(facts.categories).sort((a,b)=>b[1]-a[1]);
  return {...facts,provisional:!facts.complete,rankedCategories};
}
export function renderMonthEnd(facts) {
  if(facts.provisional)return [`${facts.window.start.slice(0,7)} provisional review: known posted spending subtotal ${money(facts.spentCents)}. Reconciliation is incomplete; final spending and budget performance are unavailable.`];
  return [`${facts.window.start.slice(0,7)} ${facts.provisional?'provisional':'closed'}: ${money(facts.spentCents)} posted spending against ${money(facts.budgetCents)}. ${money(Math.abs(facts.remainingCents))} ${facts.remainingCents<0?'over':'under'} budget.`,...facts.rankedCategories.slice(0,3).map(([name,amount])=>`${name}: ${money(amount)}.`)];
}
export async function persistReport(db, {owner,key,facts,bubbles,now,currentDate,jobDate,aiAvailable}) {
  // Prevent a missed prior-day job from becoming today's report; no fallback on AI outage.
  if (!aiAvailable) return {held:'ai_unavailable'};
  if (key.startsWith('daily:') && jobDate!==currentDate) return {held:'expired_daily'};
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
    const previous=(await tx.query('SELECT version FROM finance_snapshots WHERE owner_id=$1 AND period_key=$2 ORDER BY version DESC LIMIT 1',[owner,key])).rows[0];
    if (previous) return {duplicate:true};
    const snapshotId=randomUUID();
    await tx.query('INSERT INTO finance_snapshots(owner_id,id,period_key,version,facts,created_at) VALUES($1,$2,$3,1,$4,$5)',[owner,snapshotId,key,facts,now]);
    await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4)",[owner,randomUUID(),key,{snapshotId,bubbles}]);
    return {saved:true,snapshotId};
  });
}

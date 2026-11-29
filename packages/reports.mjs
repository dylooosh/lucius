import { randomUUID } from 'node:crypto';
import { previousMonth, snapshot, money, localDate } from './finance.mjs';
const clockParts = instant => Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
export async function scheduleReports(ledger, owner, instant, { dailyHour=19, monthEndHour=9, enabled=false, monthEndGraceDays=3 }={}) {
  if (!enabled) return [];
  const now=clockParts(instant), date=localDate(instant), keys=[];
  if (Number(now.hour)>=dailyHour) {
    const key=`daily:${date}`;
    await ledger.enqueue(owner,key,'daily',{date},instant);keys.push(key);
  }
  if (Number(now.day)<=monthEndGraceDays && Number(now.hour)>=monthEndHour) {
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
export async function persistReport(db, {owner,key,facts,bubbles,now,currentDate,jobDate,aiAvailable,materialCorrectionCents=null}) {
  // Prevent a missed prior-day job from becoming today's report; no fallback on AI outage.
  if (!aiAvailable) return {held:'ai_unavailable'};
  if (key.startsWith('daily:') && jobDate!==currentDate) return {held:'expired_daily'};
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
    const previous=(await tx.query('SELECT version,facts FROM finance_snapshots WHERE owner_id=$1 AND period_key=$2 ORDER BY version DESC LIMIT 1',[owner,key])).rows[0];
    if(previous){
      const threshold=Number.isSafeInteger(materialCorrectionCents)&&materialCorrectionCents>0;
      const changed=previous.facts.spentCents!==facts.spentCents||previous.facts.complete!==facts.complete||previous.facts.budgetCents!==facts.budgetCents;
      const material=previous.facts.complete!==facts.complete||previous.facts.budgetCents!==facts.budgetCents||Math.abs(previous.facts.spentCents-facts.spentCents)>=materialCorrectionCents;
      if(!key.startsWith('month-end:')||!threshold||!changed||!material)return {duplicate:true};
      const lastKey=Number(previous.version)===1?key:key+':correction:'+previous.version;
      const delivered=(await tx.query('SELECT state FROM outbox WHERE owner_id=$1 AND key=$2',[owner,lastKey])).rows[0];
      if(delivered?.state!=='sent')return {held:'previous_delivery_unconfirmed'};
    }
    const version=previous?Number(previous.version)+1:1;
    const deliveryKey=previous?key+':correction:'+version:key;
    if(previous)bubbles=['Correction to the '+facts.window.start.slice(0,7)+' review.',...bubbles];
    const snapshotId=randomUUID();
    await tx.query('INSERT INTO finance_snapshots(owner_id,id,period_key,version,facts,created_at) VALUES($1,$2,$3,$4,$5,$6)',[owner,snapshotId,key,version,facts,now]);
    await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4)",[owner,randomUUID(),deliveryKey,{snapshotId,bubbles}]);
    return {saved:true,snapshotId,version};
  });
}

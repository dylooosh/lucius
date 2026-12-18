import {exclusions,muted,evening} from './contact-policy.mjs';
import { randomUUID,createHash } from 'node:crypto';
import { previousMonth, snapshot, money, localDate,categoryAmount } from './finance.mjs';
import {monthWindow} from './finance.mjs';
// Calendar-day cadence survives month boundaries and DST without drifting the
// local delivery hour. The anchor is a reporting day, not a last-run timestamp.
export function regularReportDay(date,schedule={}) {
  if(!schedule||schedule.everyDays===undefined)return true;
  if(!Number.isInteger(schedule.everyDays)||schedule.everyDays<1||schedule.everyDays>31)throw Error('invalid_report_cadence');
  monthWindow(date);monthWindow(schedule.anchorDate);
  const days=Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(schedule.anchorDate+'T00:00:00Z'))/86400000);
  return days>=0&&days%schedule.everyDays===0;
}
const clockParts = instant => Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
export async function scheduleReports(ledger, owner, instant, { dailyHour=19, monthEndHour=9, enabled=false, monthEndGraceDays=3, regularSchedule={},blocked=new Set() }={}) {
  if (!enabled) return [];
  const now=clockParts(instant), date=localDate(instant), keys=[];
  if (Number(now.hour)>=dailyHour&&regularReportDay(date,regularSchedule)) {
    const key=`daily:${date}`;
    if(muted(blocked,key))return keys;await ledger.enqueue(owner,key,'daily',{date},instant);keys.push(key);
  }
  if (Number(now.day)<=monthEndGraceDays && Number(now.hour)>=monthEndHour) {
    const window=previousMonth(date), key=`month-end:${window.start.slice(0,7)}`;
    if(muted(blocked,key))return keys;await ledger.enqueue(owner,key,'month-end',{window},instant);keys.push(key);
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
export function materialReportChange(previous,facts,threshold){
 if(!Number.isSafeInteger(threshold)||threshold<=0)return false;
 const categoryChanged=[...new Set([...Object.keys(previous.categories||{}),...Object.keys(facts.categories||{})])].some(category=>Math.abs(categoryAmount(previous.categories,category)-categoryAmount(facts.categories,category))>=threshold);
 return previous.budgetCents!==facts.budgetCents||Math.abs(previous.spentCents-facts.spentCents)>=threshold||categoryChanged;
}
export async function scheduleCorrections({db,ledger,owner,factsForDate,now=new Date().toISOString(),enabled=false,thresholdCents}){
 if(!enabled||!Number.isSafeInteger(thresholdCents)||thresholdCents<=0)return [];
 const latest=(await db.query("SELECT DISTINCT ON(period_key) period_key,facts,version FROM finance_snapshots WHERE owner_id=$1 AND period_key LIKE 'month-end:%' ORDER BY period_key,version DESC",[owner])).rows;
 const keys=[],blocked=await exclusions(db,owner);
 for(const previous of latest){
  const period=previous.period_key.slice('month-end:'.length);
  if(!/^\d{4}-\d{2}$/.test(period))continue;
  if(blocked.has(period))continue;
  const [year,month]=period.split('-').map(Number);
  const date=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  if(Date.parse(now)-Date.parse(date+'T23:59:59Z')>93*86400000||date>=localDate(now))continue;
  const facts=await factsForDate(date);
  if(!materialReportChange(previous.facts,facts,thresholdCents))continue;
  const key='correction:'+period+':'+localDate(now);
  const signature=createHash('sha256').update(JSON.stringify([previous.version,facts.spentCents,facts.budgetCents,Object.keys(facts.categories||{}).sort().map(k=>[k,categoryAmount(facts.categories,k)])])).digest('hex');
  if((await db.query("SELECT 1 FROM jobs WHERE owner_id=$1 AND kind='month-end-correction' AND payload->>'signature'=$2 AND payload->>'periodKey'=$3 AND state IN ('queued','running','held') LIMIT 1",[owner,signature,previous.period_key])).rows.length)continue;
  await ledger.enqueue(owner,key,'month-end-correction',{periodKey:previous.period_key,date,signature},new Date(Math.max(Date.parse(now),Date.parse(evening(now)))).toISOString());
  keys.push(key);
 }
 return keys;
}
export async function persistReport(db, {owner,key,facts,bubbles,now,currentDate,jobDate,aiAvailable,materialCorrectionCents=null,expectedVersion}) {
  // Prevent a missed prior-day job from becoming today's report; no fallback on AI outage.
  if (!aiAvailable) return {held:'ai_unavailable'};
  if (key.startsWith('daily:') && jobDate!==currentDate) return {held:'expired_daily'};
  return db.transaction(async tx=>{
    const current=(await tx.query('SELECT version FROM owners WHERE id=$1 FOR UPDATE',[owner])).rows[0];
    if(expectedVersion!==undefined&&Number(current?.version)!==expectedVersion)throw Error('stale_version');
    if(muted(await exclusions(tx,owner),key,...bubbles))return {suppressed:true};
    const previous=(await tx.query('SELECT version,facts FROM finance_snapshots WHERE owner_id=$1 AND period_key=$2 ORDER BY version DESC LIMIT 1',[owner,key])).rows[0];
    if(previous){
      if(!key.startsWith('month-end:')||!materialReportChange(previous.facts,facts,materialCorrectionCents))return {duplicate:true};
      const lastKey=Number(previous.version)===1?key:key+':correction:'+previous.version;
      const delivered=(await tx.query('SELECT state FROM outbox WHERE owner_id=$1 AND key=$2',[owner,lastKey])).rows[0];
      if(delivered?.state!=='sent')return {held:'previous_delivery_unconfirmed'};
    }
    const version=previous?Number(previous.version)+1:1;
    const deliveryKey=previous?key+':correction:'+version:key;
    if(previous){
      const change=facts.spentCents-previous.facts.spentCents;
      bubbles=['Correction to the '+facts.window.start.slice(0,7)+' review. '+(change?'Posted spending moved '+(change>0?'up ':'down ')+money(Math.abs(change))+' from '+money(previous.facts.spentCents)+'.':'The spending total is unchanged. '+(facts.budgetCents!==previous.facts.budgetCents?'The allowance changed.':'The category breakdown changed.')),...bubbles];
    }
    const snapshotId=randomUUID();
    await tx.query('INSERT INTO finance_snapshots(owner_id,id,period_key,version,facts,created_at) VALUES($1,$2,$3,$4,$5,$6)',[owner,snapshotId,key,version,facts,now]);
    await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'text',$4)",[owner,randomUUID(),deliveryKey,{snapshotId,bubbles,...(expectedVersion!==undefined?{ledgerVersion:expectedVersion,reportContext:{date:facts.date,phase:key.startsWith('daily:')?'daily':'month-end',ownerRequested:false}}:{})}]);
    return {saved:true,snapshotId,version};
  });
}

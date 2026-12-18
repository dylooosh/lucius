import {localDate} from './finance.mjs';
const months='january february march april may june july august september october november december'.split(' ');
export function excludedMonths(rules){
 const periods=new Set();
 for(const {definition:d,revoked_at} of rules){
  if(revoked_at||d?.action!=='owner_guideline'||d.scope!=='communication')continue;
  const match=String(d.text).toLowerCase().match(/\b(?:do not|don't|don’t|never|avoid|stop) (?:bring(?:ing)? up|mention(?:ing)?|discuss(?:ing)?|report(?:ing)? on|send(?:ing)? updates (?:about|for)) (?:the month of )?([a-z]+) (20\d\d)\b/);
  if(match&&months.includes(match[1]))periods.add(match[2]+'-'+String(months.indexOf(match[1])+1).padStart(2,'0'));
 }
 return periods;
}
export async function exclusions(db,owner){
 return excludedMonths((await db.query("SELECT definition FROM rules WHERE owner_id=$1 AND revoked_at IS NULL AND definition->>'action'='owner_guideline'",[owner])).rows);
}
export function muted(periods,...values){
 return [...periods].some(period=>{
  const [year,month]=period.split('-'),name=months[Number(month)-1];
  return values.some(v=>String(v).includes(period)||new RegExp('\\b'+name.slice(0,3)+'(?:'+name.slice(3)+')?\\b'+(localDate(new Date()).startsWith(year)?'(?!\\.? (?:\\d{1,2},? )?(?!'+year+')20\\d\\d)':'\\.? (?:\\d{1,2},? )?'+year+'\\b'),'i').test(String(v)));
 });
}
export function evening(instant){
 const date=localDate(instant);
 for(const hour of [2,3]){
  const d=new Date(Date.parse(date+'T00:00:00Z')+(24+hour)*3600000);
  if(new Intl.DateTimeFormat('en-US',{hourCycle:'h23',hour:'2-digit',timeZone:'America/Los_Angeles'}).format(d)==='19')return d.toISOString();
 }
 throw Error('invalid_pacific_time');
}

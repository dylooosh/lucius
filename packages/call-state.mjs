import {localDate}from'./finance.mjs';
export function nextCheckIn(instant){
 let date=localDate(instant);
 for(let n=0;n<2;n++){
  const [y,m,d]=date.split('-').map(Number);let candidate=new Date(Date.UTC(y,m-1,d,19)+7*3600000);
  const hour=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',hourCycle:'h23'}).format(candidate);
  if(Number(hour)!==19)candidate=new Date(candidate.getTime()+3600000);
  if(candidate.getTime()>new Date(instant).getTime())return candidate.toISOString();
  date=new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10);
 }
 throw Error('checkin_time_unavailable');
}

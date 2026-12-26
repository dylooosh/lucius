import{cardSafeText}from'./card-privacy.mjs';
import {localDate,monthWindow} from './finance.mjs';
const small=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
export function integerWords(value){
 let n=BigInt(value);if(n<0n)return 'minus '+integerWords(-n);
 if(n<20n)return small[Number(n)];if(n<100n)return tens[Number(n/10n)]+(n%10n?'-'+small[Number(n%10n)]:'');
 if(n<1000n)return small[Number(n/100n)]+' hundred'+(n%100n?' '+integerWords(n%100n):'');
 for(const [scale,name]of [[1000000000000000n,'quadrillion'],[1000000000000n,'trillion'],[1000000000n,'billion'],[1000000n,'million'],[1000n,'thousand']])if(n>=scale)return integerWords(n/scale)+' '+name+(n%scale?' '+integerWords(n%scale):'');
}
const ordinals=['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth','thirteenth','fourteenth','fifteenth','sixteenth','seventeenth','eighteenth','nineteenth','twentieth'];
const ordinal=day=>day<=20?ordinals[day]:day===30?'thirtieth':(day<30?'twenty':'thirty')+'-'+ordinals[day%10];
const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
export function formatSpeechText(text,{currentYear=Number(localDate(new Date()).slice(0,4))}={}){
 text=cardSafeText(text).replace(/\b([Aa]) (Apple Cash|ACH|ATM|online|incoming|outgoing)\b/g,'$1n $2').replace(/\bthe (Apple Cash|Zelle) (?:payment|transfer) payment\b/gi,'the $1 payment');
 let result=text.replace(/(-?)\$\s*(-?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d|[,.]\d)/g,(_,a,b,dollars,fraction)=>{
  const whole=BigInt(dollars.replaceAll(',','')),cents=Number(fraction||0);
  const sign=a||b?'minus ':'';
  const units=whole?integerWords(whole)+' '+(whole===1n?'dollar':'dollars'):'';
  const change=cents?integerWords(cents)+' '+(cents===1?'cent':'cents'):'';
  return sign+(units&&change?units+' and '+change:units||change||'zero dollars');
 });
 result=result.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,(full,y,m,d)=>{
  try{monthWindow(full);}catch{return full;}
  return months[Number(m)-1]+' '+ordinal(Number(d))+(Number(y)===currentYear?'':', '+integerWords(y));
 });
 return result.replace(/(-?\d+)(?:\.(\d+))?%/g,(_,whole,fraction)=>integerWords(whole)+(fraction&&fraction.replace(/0+$/,'')?' point '+fraction.replace(/0+$/,'').split('').map(d=>small[Number(d)]).join(' '):'')+' percent');
}

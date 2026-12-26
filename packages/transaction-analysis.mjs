import{assertCents,monthWindow,money}from'./finance.mjs';
import{cardSafeText}from'./card-privacy.mjs';
const normalized=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const transactionDescription=t=>[t.merchant,t.raw?.name,t.raw?.original_description,t.raw?.merchant_name].filter(x=>typeof x==='string').join(' ');
const merchant=t=>String(t.raw?.merchant_name||t.merchant||'').replace(/\s+(?:ON\s+\d{1,2}\/\d{1,2}|REF(?:ERENCE)?\s*#|transaction#).*$/i,'').trim();
const own=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const text=value=>typeof value==='string'&&value.trim().length>0&&value.length<=120&&normalized(value).length>0&&!/[\x00-\x1f]/.test(value);
export function validateAnalysisSelector(s,accounts){
 if(!own(s,['from','through','merchant','counterparty','descriptionAny','category','accountId','purposes','status','direction','metric']))throw Error('invalid_analysis_selector');
 monthWindow(s.from);monthWindow(s.through);
 if(s.from>s.through||Date.parse(s.through)-Date.parse(s.from)>3660*86400000)throw Error('invalid_analysis_window');
 for(const key of ['merchant','counterparty','category'])if(s[key]!==undefined&&!text(s[key]))throw Error('invalid_analysis_filter');
 if(s.descriptionAny!==undefined&&(!Array.isArray(s.descriptionAny)||!s.descriptionAny.length||s.descriptionAny.length>20||s.descriptionAny.some(v=>!text(v))))throw Error('invalid_analysis_filter');
 if(s.accountId!==undefined&&!accounts.some(a=>a.id===s.accountId))throw Error('unowned_analysis_account');
 if(s.purposes!==undefined&&(!Array.isArray(s.purposes)||!s.purposes.length||s.purposes.some(p=>!['spending','refund','rent','car_payment','credit_card_payment','pass_through','internal_transfer','savings_transfer','income','unclassified'].includes(p))))throw Error('invalid_analysis_purpose');
 if(s.status!==undefined&&!['posted','pending','all'].includes(s.status)||s.direction!==undefined&&!['debit','credit','all'].includes(s.direction)||s.metric!==undefined&&!['net','debits','credits'].includes(s.metric))throw Error('invalid_analysis_metric');
}
export function analyzeTransactions({transactions,accounts,intent}){
 if(!own(intent,['type','left','right','groupBy'])||intent.type!=='analyze_transactions')throw Error('invalid_analysis_request');
 if(intent.groupBy!==undefined&&!['merchant','category','month','date','account'].includes(intent.groupBy))throw Error('invalid_analysis_group');
 for(const s of [intent.left,...(intent.right?[intent.right]:[])])validateAnalysisSelector(s,accounts);
 const calculate=s=>{
  const rows=transactions.filter(t=>{
   if(t.removed||t.date<s.from||t.date>s.through)return false;
   const status=s.status||'posted';if(status!=='all'&&t.pending!==(status==='pending'))return false;
   if(s.direction==='debit'&&t.amountCents<=0||s.direction==='credit'&&t.amountCents>=0)return false;
   if(s.accountId&&s.accountId!==t.accountId||s.purposes&&!s.purposes.includes(t.kind))return false;
   if(s.merchant&&!normalized(merchant(t)).includes(normalized(s.merchant)))return false;
   const description=normalized(transactionDescription(t));
   if(s.counterparty&&!description.includes(normalized(s.counterparty))||s.category&&!normalized(t.category).includes(normalized(s.category)))return false;
   return !s.descriptionAny||s.descriptionAny.some(v=>description.includes(normalized(v)));
  });
  if(new Set(rows.map(t=>t.id)).size!==rows.length)throw Error('ambiguous_analysis_transactions');
  if(rows.some(t=>t.currency!=='USD'))throw Error('unsupported_analysis_currency');
  const sum=rows=>rows.reduce((s,t)=>assertCents(s+assertCents(t.amountCents)),0),debits=sum(rows.filter(t=>t.amountCents>0)),credits=-sum(rows.filter(t=>t.amountCents<0)),net=assertCents(debits-credits);
  const value=s.metric==='debits'?debits:s.metric==='credits'?credits:net;
  const groups=new Map();if(intent.groupBy)for(const t of rows){const key=intent.groupBy==='merchant'?merchant(t):intent.groupBy==='category'?(t.category||'Uncategorized'):intent.groupBy==='account'?t.accountId:intent.groupBy==='month'?t.date.slice(0,7):t.date;const group=groups.get(key)||[];group.push(t);groups.set(key,group);}
  return{selector:s,purposeBasis:s.purposes||'unfiltered_money_movements',count:rows.length,debitsCents:debits,creditsCents:credits,netCents:net,valueCents:value,rows:rows.slice(0,50).map(t=>({id:t.id,date:t.date,merchant:cardSafeText(merchant(t)),amountCents:t.amountCents,purpose:t.kind,pending:t.pending})),rowsTruncated:rows.length>50,groups:[...groups].map(([label,group])=>({...((intent.groupBy==='account')?{accountId:label}:{}),label:cardSafeText(intent.groupBy==='account'?(accounts.find(a=>a.id===label)?.label||'Account'):label),count:group.length,netCents:sum(group)})).sort((a,b)=>Math.abs(b.netCents)-Math.abs(a.netCents)).slice(0,30)};
 };
 const left=calculate(intent.left),right=intent.right?calculate(intent.right):null;
 return{readOnly:true,basis:'all_matching_stored_linked_account_records',pendingIncluded:(intent.left.status||'posted')!=='posted'||!!right&&(intent.right.status||'posted')!=='posted',left,right,differenceCents:right?assertCents(left.valueCents-right.valueCents):null};
}
export function analysisRefs(result,index){
 const prefix='analysis.'+index,refs={};
 for(const side of ['left','right'])if(result[side]){
  for(const metric of ['debits','credits','net','value'])refs[prefix+'.'+side+'.'+metric]=money(result[side][metric+'Cents']);
  result[side].rows.forEach((t,i)=>{refs[prefix+'.'+side+'.row.'+i]=money(t.amountCents);});
  result[side].groups.forEach((g,i)=>{refs[prefix+'.'+side+'.group.'+i]=money(g.netCents);});
 }
 if(result.right)refs[prefix+'.difference']=money(result.differenceCents);return refs;
}

import {cents,monthWindow} from './finance.mjs';
const amount=value=>value==null?null:cents(value);
const date=value=>{if(value==null)return null;monthWindow(value);return value;};
// Statement balance and minimum due are alternative payment bases, never two
// separate debits. Neither establishes autopay or a confirmed scheduled payment.
export function normalizeLiabilities(response,{accountIds,observedAt}){
 if(!response?.liabilities||typeof response.liabilities!=='object'||Array.isArray(response.liabilities))throw Error('invalid_liabilities_response');
 if(!Number.isFinite(Date.parse(observedAt)))throw Error('invalid_observation_time');
 const owned=new Set(accountIds),seen=new Set(),rows=[];
 for(const type of ['credit','mortgage','student','loan','line_of_credit']){
  const entries=response.liabilities?.[type];if(entries==null)continue;
  if(!Array.isArray(entries))throw Error('invalid_liabilities_response');
  for(const item of entries){
   if(!owned.has(item.account_id)||seen.has(item.account_id))throw Error('unrecognized_liability_account');
   seen.add(item.account_id);
   const row={accountId:item.account_id,type,source:'plaid_liabilities',observedAt,nextPaymentDueDate:date(item.next_payment_due_date),minimumPaymentCents:amount(item.minimum_payment_amount),statementBalanceCents:amount(item.last_statement_balance),nextPaymentCents:amount(item.next_payment_amount),lastPaymentCents:amount(item.last_payment_amount),lastPaymentDate:date(item.last_payment_date),statementIssueDate:date(item.last_statement_issue_date),overdue:typeof item.is_overdue==='boolean'?item.is_overdue:null,scheduledPaymentConfirmed:false};
   for(const key of ['minimumPaymentCents','statementBalanceCents','nextPaymentCents','lastPaymentCents'])if(row[key]!==null&&row[key]<0)throw Error('invalid_liability_amount');
   rows.push(row);
  }
 }
 return rows;
}
export async function syncLiabilities({db,plaid,owner,itemId,accessToken,observedAt=new Date().toISOString()}){
 const status=await plaid.call('/item/get',{access_token:accessToken});
 if(!status.item?.consented_products?.includes('liabilities'))return {requiresConsent:true};
 const response=await plaid.call('/liabilities/get',{access_token:accessToken});
 const accountIds=(await db.query('SELECT id FROM accounts WHERE owner_id=$1 AND item_id=$2',[owner,itemId])).rows.map(a=>a.id);
 const rows=normalizeLiabilities(response,{accountIds,observedAt});
 await db.transaction(async tx=>{
  for(const row of rows)await tx.query('INSERT INTO liability_snapshots(owner_id,item_id,account_id,observed_at,data) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[owner,itemId,row.accountId,observedAt,row]);
  await tx.query("INSERT INTO provider_health(owner_id,provider,status,checked_at) VALUES($1,$2,'healthy',$3) ON CONFLICT(owner_id,provider) DO UPDATE SET status='healthy',checked_at=excluded.checked_at,error_class=NULL",[owner,'liabilities:'+itemId,observedAt]);
 });
 return {savedAccounts:rows.length};
}

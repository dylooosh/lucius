import {cents,monthWindow} from './finance.mjs';
const bases={sandbox:'https://sandbox.plaid.com',production:'https://production.plaid.com'};
const failure=code=>Object.assign(new Error(code),{code});
export function normalizeTransaction(t){
 if(!t.transaction_id||!t.account_id||typeof t.pending!=='boolean')throw failure('invalid_transaction');
 monthWindow(t.date);
 if(t.iso_currency_code!=='USD')throw failure('unsupported_currency');
 return {id:t.transaction_id,accountId:t.account_id,date:t.date,amountCents:cents(t.amount),currency:'USD',pending:t.pending,pendingId:t.pending_transaction_id||null,kind:'unclassified',category:t.personal_finance_category?.detailed||'Uncategorized',merchant:t.merchant_name||t.name,provider:'plaid',raw:t};
}
export class Plaid {
 constructor({environment='sandbox',clientId,secret,productionApproved=false,request=fetch}){
  if(!bases[environment]||!clientId||!secret)throw failure('plaid_configuration_required');
  if(environment==='production'&&!productionApproved)throw failure('production_not_approved');
  Object.assign(this,{base:bases[environment],clientId,secret,request});
 }
 async call(path,body){
  const allowed=['/link/token/create','/link/token/get','/item/public_token/exchange','/transactions/sync','/item/get','/accounts/get','/institutions/search','/institutions/get_by_id','/liabilities/get'];
  if(!allowed.includes(path))throw failure('endpoint_not_allowed');
  let response;
  try{response=await this.request(this.base+path,{method:'POST',headers:{'content-type':'application/json','Plaid-Version':'2020-09-14'},body:JSON.stringify({...body,client_id:this.clientId,secret:this.secret}),redirect:'error',signal:AbortSignal.timeout(60000)});}catch{throw failure('plaid_unavailable');}
  let data;try{data=await response.json();}catch{throw failure('invalid_plaid_response');}
  if(!response.ok){const code=data.error_code;throw failure(/^[A-Z_]{1,80}$/.test(code||'')?code:'plaid_request_failed');}
  return data;
 }
 async link(owner){return this.call('/link/token/create',{client_name:'Lucius',user:{client_user_id:owner},products:['transactions'],country_codes:['US'],language:'en'});}
 async exchange(publicToken){return this.call('/item/public_token/exchange',{public_token:publicToken});}
 source(accessToken){return {
  sync:async(_item,cursor)=>{const p=await this.call('/transactions/sync',{access_token:accessToken,...(cursor?{cursor}:{}),count:500});if(!Array.isArray(p.added)||!Array.isArray(p.modified)||!Array.isArray(p.removed)||typeof p.next_cursor!=='string'||typeof p.has_more!=='boolean')throw failure('invalid_sync_page');return {added:p.added.map(normalizeTransaction),modified:p.modified.map(normalizeTransaction),removed:p.removed.map(x=>x.transaction_id),nextCursor:p.next_cursor,hasMore:p.has_more,historicalReady:p.transactions_update_status==='HISTORICAL_UPDATE_COMPLETE'};},
  lastProviderUpdate:async()=>{const p=await this.call('/item/get',{access_token:accessToken});return p.status?.transactions?.last_successful_update||null;}
 };}
}

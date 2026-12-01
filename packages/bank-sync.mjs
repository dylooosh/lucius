import {cents} from './finance.mjs';
import {syncLiabilities} from './liabilities.mjs';
const safeCode=error=>/^[A-Z_0-9]{1,80}$/.test(error.code||'')?error.code:'sync_failed';
export async function syncBankItems({db,ledger,plaid,owner,items,now=()=>new Date().toISOString()}){
 const outcomes=[];
 await db.transaction(async tx=>{await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);await health(tx,owner,'plaid','syncing',now());await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner]);});
 for(const item of items){
  try{
   await db.query('INSERT INTO plaid_items(owner_id,id,provider_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[owner,item.id,item.providerId]);
   const response=await plaid.call('/accounts/get',{access_token:item.accessToken});
   if(!Array.isArray(response.accounts)||!response.accounts.length)throw Error('missing_accounts');
   const observedAt=now();
   await db.transaction(async tx=>{
    await tx.query("UPDATE accounts SET coverage=jsonb_set(coverage,'{providerPresent}','false'::jsonb) WHERE owner_id=$1 AND item_id=$2",[owner,item.id]);
    const seen=new Set();
    for(const account of response.accounts){
     if(!account.account_id||!account.name||seen.has(account.account_id))throw Error('invalid_account');
     seen.add(account.account_id);
     const b=account.balances;if(b?.iso_currency_code!=='USD')throw Error('unsupported_currency');
     const productName=account.type==='credit'&&/^credit\s*card$/i.test(account.name.trim())&&account.official_name?.trim()?account.official_name.trim():account.name;
     const stored=await tx.query('INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,id) DO UPDATE SET label=excluded.label,coverage=excluded.coverage WHERE accounts.item_id=excluded.item_id RETURNING id',[owner,account.account_id,item.id,productName,{type:account.type,subtype:account.subtype,currency:b.iso_currency_code,institution:item.institutionName||null,providerPresent:true}]);
     if(!stored.rows.length)throw Error('account_item_mismatch');
     const amount=value=>value==null?null:cents(value);
     await tx.query('INSERT INTO balance_snapshots(owner_id,id,data) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[owner,`${account.account_id}:${observedAt}`,{accountId:account.account_id,observedAt,currency:'USD',providerUpdatedAt:b.last_updated_datetime||null,freshness:'cached',currentCents:amount(b.current),availableCents:amount(b.available),limitCents:amount(b.limit)}]);
    }
   });
   const rows=await ledger.sync(owner,item.id,plaid.source(item.accessToken),observedAt);
   try{
    if(!response.accounts.some(a=>['credit','loan'].includes(a.type))){await health(db,owner,'liabilities:'+item.id,'not_applicable',observedAt);}
    else{const liabilities=await syncLiabilities({db,plaid,owner,itemId:item.id,accessToken:item.accessToken,observedAt});
    if(liabilities.requiresConsent)await health(db,owner,'liabilities:'+item.id,'requires_consent',observedAt);}
   }catch(error){await health(db,owner,'liabilities:'+item.id,'error',observedAt,safeCode(error));}
   outcomes.push({syncCompleted:true,accounts:response.accounts.length,transactions:rows.length,baselineHistorical:rows.filter(t=>t.knownAtBaseline).length});
  }catch(error){
   const code=safeCode(error);
   await db.query('UPDATE plaid_items SET error_class=$3 WHERE owner_id=$1 AND id=$2',[owner,item.id,code]);
   outcomes.push({syncCompleted:false,error:code});
  }
 }
 const complete=outcomes.length>0&&outcomes.every(o=>o.syncCompleted);
 await db.transaction(async tx=>{await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);await health(tx,owner,'plaid',complete?'healthy':'error',now(),complete?null:'partial_sync_failure');await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner]);});
 return {complete,outcomes};
}
async function health(db,owner,provider,status,at,error=null){
 await db.query('INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,error_class=excluded.error_class',[owner,provider,status,at,error]);
}

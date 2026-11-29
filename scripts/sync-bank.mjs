import{syncLiabilities}from'../packages/liabilities.mjs';
import{runtimeConfig}from'../packages/runtime-config.mjs';
const config=await runtimeConfig();
import{readFile}from'node:fs/promises';import{cents}from'../packages/finance.mjs';import pg from'pg';
import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{Plaid}from'../packages/plaid.mjs';import{Ledger,PgDatabase}from'../packages/ledger.mjs';
const key=await readFile('/etc/lucius/credential.key'),c=JSON.parse(await readFile('/etc/lucius/plaid.json','utf8'));
const store=new EncryptedCredentialStore('/var/lib/lucius/bank-auth',key),saved=await store.withLock(()=>store.read());
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2});const db=new PgDatabase(pool),ledger=new Ledger(db);
const plaid=new Plaid({clientId:c.clientId,secret:c.secret,environment:'production',productionApproved:true});
try{await db.query('INSERT INTO owners(id) VALUES($1) ON CONFLICT DO NOTHING',[saved.ownerId]);
for(const item of saved.items){
await db.query('INSERT INTO plaid_items(owner_id,id,provider_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[saved.ownerId,item.id,item.providerId]);
const accounts=await plaid.call('/accounts/get',{access_token:item.accessToken});
for(const a of accounts.accounts){await db.query('INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,id) DO UPDATE SET label=excluded.label,coverage=excluded.coverage',[saved.ownerId,a.account_id,item.id,a.name,{type:a.type,subtype:a.subtype,currency:a.balances.iso_currency_code,institution:item.institutionName||null}]);}
for(const a of accounts.accounts){
const b=a.balances,at=new Date().toISOString();
const amount=v=>v==null?null:cents(v);
if(b.iso_currency_code!=='USD')continue;
await db.query('INSERT INTO balance_snapshots(owner_id,id,data) VALUES($1,$2,$3)',[saved.ownerId,`${a.account_id}:${at}`,{accountId:a.account_id,observedAt:at,currency:'USD',providerUpdatedAt:b.last_updated_datetime||null,freshness:'cached',currentCents:amount(b.current),availableCents:amount(b.available),limitCents:amount(b.limit)}]);
}
const rows=await ledger.sync(saved.ownerId,item.id,plaid.source(item.accessToken),new Date().toISOString());
console.log(JSON.stringify({accounts:accounts.accounts.length,transactions:rows.length,baselineHistorical:rows.filter(x=>x.knownAtBaseline).length,syncCompleted:true}));
try{
 const liabilities=await syncLiabilities({db,plaid,owner:saved.ownerId,itemId:item.id,accessToken:item.accessToken});
 if(liabilities.requiresConsent)await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at) VALUES($1,$2,'requires_consent',now()) ON CONFLICT(owner_id,provider) DO UPDATE SET status='requires_consent',checked_at=now(),error_class=NULL",[saved.ownerId,'liabilities:'+item.id]);
}catch(error){
 await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,$2,'error',now(),$3) ON CONFLICT(owner_id,provider) DO UPDATE SET status='error',checked_at=now(),error_class=excluded.error_class",[saved.ownerId,'liabilities:'+item.id,error.code||'liabilities_unavailable']);
}

}
await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at) VALUES($1,'plaid','healthy',now()) ON CONFLICT(owner_id,provider) DO UPDATE SET status='healthy',checked_at=now(),error_class=NULL",[saved.ownerId]);
}catch(e){
await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'plaid','error',now(),$2) ON CONFLICT(owner_id,provider) DO UPDATE SET status='error',checked_at=now(),error_class=excluded.error_class",[saved.ownerId,e.code||'sync_failed']);
console.log(JSON.stringify({error:e.code||'sync_failed'}));process.exitCode=1;}finally{await pool.end();}

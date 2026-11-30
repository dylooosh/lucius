import {randomUUID} from 'node:crypto';
import {monthWindow,localDate} from './finance.mjs';
const table=kind=>{if(!['income','obligation'].includes(kind))throw Error('invalid_schedule_kind');return kind==='income'?'forecast_income':'obligations';};
const checking=account=>account?.coverage?.type==='depository'&&account.coverage.subtype==='checking'&&account.coverage.providerPresent!==false;
export function validateSchedule(intent){
 table(intent.entryType);monthWindow(intent.date);
 if(intent.confirmed!==true||!Number.isSafeInteger(intent.amountCents)||intent.amountCents<0||typeof intent.label!=='string'||!intent.label.trim()||intent.label.length>200||typeof intent.accountId!=='string'||!intent.accountId)throw Error('invalid_confirmed_schedule');
 const included=intent.includedInBalance,basis=intent.balanceSnapshotId;
 if(!(included===null||typeof included==='boolean')||!(basis===null||typeof basis==='string')||(included===null)!==(basis===null))throw Error('invalid_balance_inclusion');
 if(intent.id!==null&&(typeof intent.id!=='string'||!intent.id))throw Error('invalid_schedule_id');
}
export async function saveCashFlow(tx,{owner,intent,sourceMessage,now=new Date().toISOString()}){
 validateSchedule(intent);const name=table(intent.entryType);
 const account=(await tx.query('SELECT coverage FROM accounts WHERE owner_id=$1 AND id=$2',[owner,intent.accountId])).rows[0];if(!checking(account))throw Error('invalid_schedule_account');
 if(intent.balanceSnapshotId!==null){
  const basis=(await tx.query("SELECT id FROM balance_snapshots WHERE owner_id=$1 AND data->>'accountId'=$2 ORDER BY (data->>'observedAt')::timestamptz DESC LIMIT 1",[owner,intent.accountId])).rows[0];
  if(basis?.id!==intent.balanceSnapshotId)throw Error('stale_balance_basis');
 }
 const previous=intent.id?(await tx.query(`SELECT data FROM ${name} WHERE owner_id=$1 AND id=$2`,[owner,intent.id])).rows[0]:null;
 if(intent.id&&!previous)throw Error('unowned_schedule');
 if(!intent.id&&(await tx.query(`SELECT id FROM ${name} WHERE owner_id=$1 AND data->>'accountId'=$2 AND data->>'date'=$3 AND (data->>'amountCents')::bigint=$4`,[owner,intent.accountId,intent.date,intent.amountCents])).rows.length)throw Error('duplicate_schedule_candidate');
 const id=intent.id||randomUUID();
 const data={accountId:intent.accountId,label:intent.label,date:intent.date,amountCents:intent.amountCents,confirmed:true,confirmedAt:now,sourceMessage,balanceSnapshotId:intent.balanceSnapshotId,includedInBalance:intent.includedInBalance};
 await tx.query(`INSERT INTO ${name}(owner_id,id,data) VALUES($1,$2,$3) ON CONFLICT(owner_id,id) DO UPDATE SET data=excluded.data`,[owner,id,data]);
 await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'cash_flow_schedule_revision',$3,$4)",[randomUUID(),owner,sourceMessage,{id,entryType:intent.entryType,previous:previous?.data||null,current:data}]);
 // Adding or editing a payment invalidates the claim that the whole horizon was checked.
 await tx.query("UPDATE owners SET settings=settings-'cashFlowCoverage' WHERE id=$1",[owner]);
 return {id};
}
export async function confirmCashFlowCoverage(tx,{owner,intent,sourceMessage,now=new Date().toISOString()}){
 monthWindow(intent.from);monthWindow(intent.through);
 if(intent.confirmed!==true||!Array.isArray(intent.accountIds)||!intent.accountIds.length||new Set(intent.accountIds).size!==intent.accountIds.length||intent.from>localDate(now)||intent.through<localDate(now)||intent.from>intent.through)throw Error('invalid_schedule_coverage');
 const accounts=(await tx.query('SELECT id,coverage FROM accounts WHERE owner_id=$1 AND id=ANY($2::text[])',[owner,intent.accountIds])).rows;
 if(accounts.length!==intent.accountIds.length||accounts.some(a=>!checking(a)))throw Error('invalid_schedule_account');
 await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{cashFlowCoverage}',$2::jsonb) WHERE id=$1",[owner,JSON.stringify({confirmed:true,accountIds:intent.accountIds,from:intent.from,through:intent.through,confirmedAt:now,sourceMessage})]);
}
export async function deleteCashFlow(tx,{owner,intent,sourceMessage}){
 const name=table(intent.entryType),previous=(await tx.query(`SELECT data FROM ${name} WHERE owner_id=$1 AND id=$2`,[owner,intent.id])).rows[0];
 if(!previous)throw Error('unowned_schedule');
 await tx.query(`DELETE FROM ${name} WHERE owner_id=$1 AND id=$2`,[owner,intent.id]);
 await tx.query("UPDATE owners SET settings=settings-'cashFlowCoverage' WHERE id=$1",[owner]);
 await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'cash_flow_schedule_deleted',$3,$4)",[randomUUID(),owner,sourceMessage,{id:intent.id,entryType:intent.entryType,previous:previous.data}]);
}

export async function confirmAvailableBalance(tx,{owner,intent,sourceMessage,now=new Date().toISOString()}){
 if(intent.confirmed!==true||!Number.isSafeInteger(intent.availableCents)||typeof intent.asOf!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/.test(intent.asOf)||!Number.isFinite(Date.parse(intent.asOf))||Date.parse(intent.asOf)>Date.parse(now)+60000)throw Error('invalid_confirmed_balance');
 const account=(await tx.query('SELECT coverage FROM accounts WHERE owner_id=$1 AND id=$2',[owner,intent.accountId])).rows[0];if(!checking(account))throw Error('invalid_schedule_account');
 const id='owner-confirmed:'+randomUUID();
 await tx.query('INSERT INTO balance_snapshots(owner_id,id,data) VALUES($1,$2,$3)',[owner,id,{accountId:intent.accountId,availableCents:intent.availableCents,currentCents:null,currency:'USD',source:'owner_confirmed',sourceMessage,confirmedAt:now,asOf:intent.asOf,observedAt:intent.asOf,providerUpdatedAt:null}]);
 return {id};
}
export async function confirmCashFlowBasis(tx,{owner,intent,sourceMessage,now=new Date().toISOString()}){
 if(intent.confirmed!==true||typeof intent.includedInBalance!=='boolean'||!Array.isArray(intent.entries)||!intent.entries.length||new Set(intent.entries.map(e=>e.entryType+':'+e.id)).size!==intent.entries.length)throw Error('invalid_balance_inclusion');
 const basis=(await tx.query("SELECT id FROM balance_snapshots WHERE owner_id=$1 AND data->>'accountId'=$2 ORDER BY (data->>'observedAt')::timestamptz DESC LIMIT 1",[owner,intent.accountId])).rows[0];
 if(!basis||basis.id!==intent.balanceSnapshotId)throw Error('stale_balance_basis');
 const account=(await tx.query('SELECT coverage FROM accounts WHERE owner_id=$1 AND id=$2',[owner,intent.accountId])).rows[0];if(!checking(account))throw Error('invalid_schedule_account');
 for(const entry of intent.entries){
  const name=table(entry.entryType),previous=(await tx.query(`SELECT data FROM ${name} WHERE owner_id=$1 AND id=$2`,[owner,entry.id])).rows[0];
  if(!previous||previous.data.accountId!==intent.accountId)throw Error('unowned_schedule');
  const data={...previous.data,balanceSnapshotId:basis.id,includedInBalance:intent.includedInBalance,inclusionSourceMessage:sourceMessage,inclusionConfirmedAt:now};
  await tx.query(`UPDATE ${name} SET data=$3 WHERE owner_id=$1 AND id=$2`,[owner,entry.id,data]);
  await tx.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'cash_flow_inclusion_confirmed',$3,$4)",[randomUUID(),owner,sourceMessage,{id:entry.id,entryType:entry.entryType,previous:previous.data,current:data}]);
 }
}

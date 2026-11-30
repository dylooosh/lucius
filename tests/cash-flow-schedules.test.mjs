import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {Ledger} from '../packages/ledger.mjs';import {localDate} from '../packages/finance.mjs';
async function fixture(){const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");for(const [id,type,subtype]of [['checking','depository','checking'],['card','credit','credit card']])await db.query("INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner',$1,'item','Synthetic account',$2)",[id,{type,subtype,providerPresent:true}]);return db;}
const intent={type:'save_cash_flow',id:null,entryType:'income',accountId:'checking',label:'Synthetic paycheck',date:'2028-11-30',amountCents:150000,confirmed:true,includedInBalance:null,balanceSnapshotId:null};
async function apply(db,intent,key){const owner=(await db.query('SELECT version FROM owners')).rows[0];return new Ledger(db).applyIntent({owner:'owner',messageId:key,providerKey:key,channel:'text',content:'Synthetic explicit confirmation',expectedVersion:Number(owner.version),intent});}
test('Confirmed schedules persist exact cents and provenance, replay once, and require owned checking accounts',async()=>{
 const db=await fixture();try{
  await apply(db,intent,'create');assert.equal((await db.query('SELECT data FROM forecast_income')).rows[0].data.amountCents,150000);
  await apply(db,intent,'create');assert.equal((await db.query('SELECT count(*) FROM forecast_income')).rows[0].count,1);
  await assert.rejects(apply(db,intent,'duplicate'),/duplicate_schedule_candidate/);
  for(const patch of [{accountId:'unowned'},{accountId:'card'},{confirmed:false},{amountCents:1.5},{date:'2028-02-30'},{includedInBalance:false,balanceSnapshotId:null}])await assert.rejects(apply(db,{...intent,...patch},JSON.stringify(patch)));
 }finally{await db.close();}
});
test('Editing or deleting an owned schedule preserves its history and invalidates whole-horizon confirmation',async()=>{
 const db=await fixture();try{
  await apply(db,intent,'create');const id=(await db.query('SELECT id FROM forecast_income')).rows[0].id;
  const today=localDate(new Date());await apply(db,{type:'confirm_cash_flow_coverage',accountIds:['checking'],from:today,through:'2028-12-31',confirmed:true},'coverage');
  assert.equal((await db.query('SELECT settings FROM owners')).rows[0].settings.cashFlowCoverage.confirmed,true);
  await apply(db,{...intent,id,amountCents:160000},'edit');assert.equal((await db.query('SELECT settings FROM owners')).rows[0].settings.cashFlowCoverage,undefined);
  assert.equal((await db.query("SELECT count(*) FROM audit_log WHERE action='cash_flow_schedule_revision'")).rows[0].count,2);
  await assert.rejects(apply(db,{type:'delete_cash_flow',id:'unowned',entryType:'income'},'wrong-delete'),/unowned_schedule/);
  await apply(db,{type:'delete_cash_flow',id,entryType:'income'},'delete');assert.equal((await db.query('SELECT count(*) FROM forecast_income')).rows[0].count,0);
 }finally{await db.close();}
});
test('Balance inclusion binds to the current owned snapshot and stale basis is rejected',async()=>{
 const db=await fixture();try{
  await db.query("INSERT INTO balance_snapshots(owner_id,id,data) VALUES('owner','basis',$1)",[{accountId:'checking',observedAt:new Date().toISOString()}]);
  await assert.rejects(apply(db,{...intent,includedInBalance:false,balanceSnapshotId:'unowned'},'wrong-basis'),/stale_balance_basis/);
  await apply(db,{...intent,includedInBalance:false,balanceSnapshotId:'basis'},'included');
  assert.equal((await db.query('SELECT data FROM forecast_income')).rows[0].data.includedInBalance,false);
 }finally{await db.close();}
});
import {cashFlowContext} from '../packages/cash-flow-context.mjs';
test('Explicit owner balance and inclusion confirmations complete a forecast without faking a bank timestamp',async()=>{
 const db=await fixture();try{
  const now=new Date().toISOString(),today=localDate(now),tomorrow=new Date(Date.parse(today+'T00:00Z')+86400000).toISOString().slice(0,10);
  await apply(db,{...intent,date:tomorrow,amountCents:100000},'income');
  await apply(db,{...intent,entryType:'obligation',label:'Synthetic bill',date:today,amountCents:15000},'bill');
  await apply(db,{type:'confirm_available_balance',accountId:'checking',availableCents:10000,asOf:now,confirmed:true},'balance');
  await apply(db,{type:'confirm_cash_flow_coverage',accountIds:['checking'],from:today,through:tomorrow,confirmed:true},'coverage');
  const income=(await db.query('SELECT id,data FROM forecast_income')).rows[0],bill=(await db.query('SELECT id,data FROM obligations')).rows[0],balance=(await db.query('SELECT id,data FROM balance_snapshots')).rows[0];
  assert.equal(balance.data.providerUpdatedAt,null);assert.equal(balance.data.source,'owner_confirmed');
  const context=async()=>cashFlowContext({accounts:[{id:'checking',label:'Synthetic checking',coverage:{type:'depository',subtype:'checking',providerPresent:true}}],balances:[{...balance.data,snapshotId:balance.id,stale:false}],income:(await db.query('SELECT id,data FROM forecast_income')).rows.map(r=>({...r.data,id:r.id})),obligations:(await db.query('SELECT id,data FROM obligations')).rows.map(r=>({...r.data,id:r.id})),coverage:(await db.query('SELECT settings FROM owners')).rows[0].settings.cashFlowCoverage,now:new Date().toISOString()});
  assert.equal((await context()).accounts[0].certain,false);
  await apply(db,{type:'confirm_cash_flow_basis',accountId:'checking',entries:[{entryType:'income',id:income.id},{entryType:'obligation',id:bill.id}],balanceSnapshotId:balance.id,includedInBalance:false,confirmed:true},'inclusion');
  const forecast=(await context()).accounts[0];assert.equal(forecast.certain,true);assert.equal(forecast.lowestCents,-5000);assert.equal(forecast.basis,'owner_confirmed_available_balance');assert.equal(forecast.balanceProviderUpdatedAt,null);
  await assert.rejects(apply(db,{type:'confirm_cash_flow_basis',accountId:'checking',entries:[{entryType:'income',id:'unowned'}],balanceSnapshotId:balance.id,includedInBalance:false,confirmed:true},'unowned-inclusion'),/unowned_schedule/);
  await assert.rejects(apply(db,{type:'confirm_available_balance',accountId:'checking',availableCents:10000,asOf:new Date(Date.now()+86400000).toISOString(),confirmed:true},'future-balance'),/invalid_confirmed_balance/);
 }finally{await db.close();}
});

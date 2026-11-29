import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {Ledger} from '../packages/ledger.mjs';import {syncBankItems} from '../packages/bank-sync.mjs';
test('A disconnected bank never prevents other banks from syncing; missing provider accounts remain explicit',async()=>{
 const db=new PGlite();try{
 for(const f of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id) VALUES('owner')");
 let count=2;
 const plaid={call:async(path,{access_token:token})=>{
  if(token==='failed')throw Object.assign(Error('fixture'),{code:'ITEM_LOGIN_REQUIRED'});
  if(path==='/item/get')return{item:{consented_products:['transactions']}};
  return{accounts:Array.from({length:count},(_,i)=>({account_id:'account'+i,name:'Synthetic account '+i,type:'depository',subtype:'checking',balances:{iso_currency_code:'USD',available:100,current:100}}))};
 },source:()=>({sync:async()=>({added:[],modified:[],removed:[],nextCursor:'fixture-cursor',hasMore:false,historicalReady:true}),lastProviderUpdate:async()=>new Date().toISOString()})};
 const items=[{id:'failed-item',providerId:'fixture-provider1',accessToken:'failed'},{id:'healthy-item',providerId:'fixture-provider2',accessToken:'healthy'}];
 const options={db,ledger:new Ledger(db),plaid,owner:'owner',items};
 let result=await syncBankItems(options);assert.equal(result.complete,false);assert.equal(result.outcomes[0].error,'ITEM_LOGIN_REQUIRED');assert.equal(result.outcomes[1].syncCompleted,true);
 assert.equal((await db.query("SELECT initialized FROM plaid_items WHERE id='healthy-item'")).rows[0].initialized,true);
 assert.equal((await db.query("SELECT error_class FROM plaid_items WHERE id='failed-item'")).rows[0].error_class,'ITEM_LOGIN_REQUIRED');
 count=1;await syncBankItems(options);
 assert.equal((await db.query("SELECT coverage FROM accounts WHERE id='account1'")).rows[0].coverage.providerPresent,false);
 assert.equal((await db.query("SELECT coverage FROM accounts WHERE id='account0'")).rows[0].coverage.providerPresent,true);
 }finally{await db.close();}
});

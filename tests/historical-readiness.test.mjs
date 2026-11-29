import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';import{Ledger}from'../packages/ledger.mjs';import{Plaid}from'../packages/plaid.mjs';
test('Empty and partial initial imports remain baseline until historical data is complete',async()=>{
 const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('o');INSERT INTO plaid_items(owner_id,id) VALUES('o','i')");
 const ledger=new Ledger(db);let ready=false,records=[];
 const source={sync:async()=>({added:records,modified:[],removed:[],nextCursor:'cursor',hasMore:false,historicalReady:ready}),lastProviderUpdate:async()=>new Date().toISOString()};
 await ledger.sync('o','i',source,new Date().toISOString());assert.equal((await db.query('SELECT initialized FROM plaid_items')).rows[0].initialized,false);
 const tx=id=>({id,date:'2026-10-12',amountCents:1234,currency:'USD',kind:'spending',pending:false});
 records=[tx('initial')];await ledger.sync('o','i',source,new Date().toISOString());
 records=[tx('historical')];ready=true;await ledger.sync('o','i',source,new Date().toISOString());
 assert.equal((await db.query('SELECT initialized FROM plaid_items')).rows[0].initialized,true);assert.equal((await db.query('SELECT data FROM transactions')).rows.every(x=>x.data.knownAtBaseline),true);
 records=[{...tx('new'),date:'2026-11-28'}];await ledger.sync('o','i',source,new Date().toISOString());assert.equal((await db.query("SELECT data FROM transactions WHERE id='new'")).rows[0].data.knownAtBaseline,false);await db.close();
});
test('Plaid adapter explicitly distinguishes initial from historical completion',async()=>{
 for(const status of ['NOT_READY','INITIAL_UPDATE_COMPLETE','HISTORICAL_UPDATE_COMPLETE',undefined]){
  const plaid=new Plaid({clientId:'synthetic',secret:'synthetic',request:async()=>({ok:true,json:async()=>({added:[],modified:[],removed:[],next_cursor:'c',has_more:false,transactions_update_status:status})})});
  assert.equal((await plaid.source('synthetic').sync('i')).historicalReady,status==='HISTORICAL_UPDATE_COMPLETE');
 }
});

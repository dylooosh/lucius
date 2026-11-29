import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeLiabilities,syncLiabilities} from '../packages/liabilities.mjs';
const options={accountIds:['card'],observedAt:'2026-11-29T12:00:00Z'};
test('Card statements preserve null due dates and distinct minimum/full balances without inventing autopay',()=>{
 const response={liabilities:{credit:[{account_id:'card',next_payment_due_date:'2026-12-10',minimum_payment_amount:35,last_statement_balance:493.27,last_payment_amount:null,last_payment_date:null}]}};
 const [row]=normalizeLiabilities(response,options);
 assert.equal(row.minimumPaymentCents,3500);assert.equal(row.statementBalanceCents,49327);assert.equal(row.scheduledPaymentConfirmed,false);assert.equal(row.nextPaymentCents,null);
 assert.equal(row.lastPaymentDate,null);
 assert.equal(normalizeLiabilities({liabilities:{credit:[{account_id:'card',next_payment_due_date:null,minimum_payment_amount:null}]}},options)[0].nextPaymentDueDate,null);
 assert.throws(()=>normalizeLiabilities(response,{...options,accountIds:['someone-else']}),/unrecognized/);
 assert.throws(()=>normalizeLiabilities({liabilities:{credit:[{account_id:'card',next_payment_due_date:'2026-02-30'}]}},options),/invalid_date/);
});
test('Liabilities never auto-adds a product when consent is absent',async()=>{
 const calls=[];
 const result=await syncLiabilities({db:null,plaid:{call:async(path)=>{calls.push(path);return{item:{consented_products:['transactions']}};}},owner:'fixture',itemId:'item',accessToken:'synthetic'});
 assert.deepEqual(calls,['/item/get']);assert.deepEqual(result,{requiresConsent:true});
});

test('Liability ingestion rejects an unrelated account before committing any snapshot',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const {readFile}=await import('node:fs/promises');
 const db=new PGlite();try{
 for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO plaid_items(owner_id,id) VALUES('owner','item');INSERT INTO accounts(owner_id,id,item_id,label) VALUES('owner','card','item','Synthetic card')");
 let unrelated=true;
 const plaid={call:async path=>path==='/item/get'?{item:{consented_products:['transactions','liabilities']}}:{liabilities:{credit:[{account_id:'card',minimum_payment_amount:30},...(unrelated?[{account_id:'unrelated',minimum_payment_amount:50}]:[])]}}};
 const options={db,plaid,owner:'owner',itemId:'item',accessToken:'synthetic',observedAt:'2026-11-29T12:00:00Z'};
 await assert.rejects(syncLiabilities(options),/unrecognized/);
 assert.equal((await db.query('SELECT count(*) FROM liability_snapshots')).rows[0].count,0);
 unrelated=false;assert.deepEqual(await syncLiabilities(options),{savedAccounts:1});
 await syncLiabilities(options);assert.equal((await db.query('SELECT count(*) FROM liability_snapshots')).rows[0].count,1);
 }finally{await db.close();}
});

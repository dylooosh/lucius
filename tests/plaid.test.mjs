import test from 'node:test';import assert from 'node:assert/strict';import {Plaid,normalizeTransaction} from '../packages/plaid.mjs';
test('Plaid preserves pending linkage and requires classification',()=>{
 const tx=normalizeTransaction({transaction_id:'t',account_id:'a',pending:false,pending_transaction_id:'p',date:'2026-11-28',amount:12.34,iso_currency_code:'USD'});
 assert.equal(tx.amountCents,1234);assert.equal(tx.pendingId,'p');assert.equal(tx.kind,'unclassified');
 assert.throws(()=>normalizeTransaction({...tx,transaction_id:'t',account_id:'a',amount:1,iso_currency_code:'CAD'}));
});
test('Production needs approval and mutation errors remain restartable without leaking secrets',async()=>{
 assert.throws(()=>new Plaid({environment:'production',clientId:'id',secret:'secret'}),/production_not_approved/);
 const p=new Plaid({clientId:'id',secret:'secret',request:async()=>({ok:false,json:async()=>({error_code:'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION',error_message:'secret'})})});
 await assert.rejects(p.source('token').sync('item',null),e=>e.code==='TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'&&!e.message.includes('secret'));
 await assert.rejects(p.call('/transfer/create',{}),/endpoint_not_allowed/);
});

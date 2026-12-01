import test from'node:test';import assert from'node:assert/strict';import{matchOwnedTransfers}from'../packages/transfers.mjs';import{classifyTransaction}from'../packages/classification.mjs';
const accounts=[{id:'checking',type:'depository'},{id:'savings',type:'depository'},{id:'card',type:'credit'},{id:'loan',type:'loan'}];
const tx=(id,accountId,amountCents,detailed='TRANSFER_OUT_ACCOUNT_TRANSFER')=>({id,accountId,amountCents,date:'2026-11-12',currency:'USD',pending:false,raw:{personal_finance_category:{detailed,confidence_level:'HIGH'}}});
test('Unique owned transfer/card-payment pairs exclude both sides without guessing savings goals',()=>{
 const movements=[tx('a','checking',4567),tx('b','savings',-4567),tx('c','checking',8901,'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'),tx('d','card',-8901,'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')];
 const matched=matchOwnedTransfers(movements,accounts);assert.deepEqual(matched,{a:'internal_transfer',b:'internal_transfer',c:'credit_card_payment',d:'credit_card_payment'});
 assert.equal(classifyTransaction(movements[0],{matchedPurposes:matched}).kind,'internal_transfer');
 assert.equal(classifyTransaction(movements[0],{matchedPurposes:matched,confirmedPurposes:{a:'spending'}}).kind,'spending');
});
test('Ambiguous, pending, outside-account and loan movements remain unresolved',()=>{
 const a=tx('a','checking',1234),b=tx('b','savings',-1234);
 assert.deepEqual(matchOwnedTransfers([a,b,{...b,id:'duplicate'}],accounts),{});
 assert.deepEqual(matchOwnedTransfers([a,{...b,pending:true}],accounts),{});
 assert.deepEqual(matchOwnedTransfers([a,{...b,accountId:'unlinked'}],accounts),{});
 assert.deepEqual(matchOwnedTransfers([a,{...b,accountId:'loan'}],accounts),{});
 assert.deepEqual(matchOwnedTransfers([a,b],accounts,{excludedIds:['a']}),{});
 assert.deepEqual(matchOwnedTransfers([a,{...b,date:'2026-11-25'}],accounts),{});
});

test('Explicit car repayments pair with the corresponding owned-loan receipt without counting either as shopping',()=>{
 const owned=[...accounts,{id:'auto-loan',coverage:{type:'loan'}}];const movements=[tx('payment','checking',45678,'LOAN_PAYMENTS_CAR_PAYMENT'),tx('receipt','auto-loan',-45678,'LOAN_PAYMENTS_OTHER_PAYMENT')];
 const matched=matchOwnedTransfers(movements,owned);assert.deepEqual(matched,{payment:'car_payment',receipt:'car_payment'});
 assert.equal(classifyTransaction(movements[1],{matchedPurposes:matched}).kind,'car_payment');
 assert.deepEqual(matchOwnedTransfers([...movements,{...movements[1],id:'duplicate'}],owned),{});
});

import test from'node:test';import assert from'node:assert/strict';import{classifyTransaction,classificationCoverage}from'../packages/classification.mjs';
const t={id:'t',merchant:'Cafe',amountCents:1200,raw:{personal_finance_category:{primary:'FOOD_AND_DRINK',detailed:'FOOD_AND_DRINK_COFFEE',confidence_level:'HIGH'}}};
test('Ambiguous payments and negative inflows never silently become spending',()=>{
 assert.equal(classifyTransaction(t).kind,'spending');
 for(const changes of [{merchant:'Apple Cash'},{amountCents:-1200},{raw:{personal_finance_category:{primary:'TRANSFER_OUT',confidence_level:'HIGH'}}}])assert.equal(classifyTransaction({...t,...changes}).kind,'unclassified');
 assert.equal(classifyTransaction(t,{confirmedPurposes:{t:'rent'}}).kind,'rent');
 assert.equal(classificationCoverage([classifyTransaction({...t,merchant:'Venmo'})]).complete,false);
});

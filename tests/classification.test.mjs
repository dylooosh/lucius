import test from'node:test';import assert from'node:assert/strict';import{classifyTransaction,classificationCoverage}from'../packages/classification.mjs';
const t={id:'t',merchant:'Cafe',amountCents:1200,raw:{personal_finance_category:{primary:'FOOD_AND_DRINK',detailed:'FOOD_AND_DRINK_COFFEE',confidence_level:'HIGH'}}};
test('Ambiguous payments and negative inflows never silently become spending',()=>{
 assert.equal(classifyTransaction(t).kind,'spending');
 for(const changes of [{merchant:'Apple Cash'},{amountCents:-1200},{raw:{personal_finance_category:{primary:'TRANSFER_OUT',confidence_level:'HIGH'}}}])assert.equal(classifyTransaction({...t,...changes}).kind,'unclassified');
 assert.equal(classifyTransaction(t,{confirmedPurposes:{t:'rent'}}).kind,'rent');
 assert.equal(classificationCoverage([classifyTransaction({...t,merchant:'Venmo'})]).complete,false);
});
test('Explicit provider rent, utility, salary and owned-card payment evidence stays distinct from ambiguous apps or loan interest',()=>{
 const fixture=(detail,amount,primary)=>({...t,accountId:'card',amountCents:amount,raw:{personal_finance_category:{primary,detailed:detail,confidence_level:'HIGH'}}});
 assert.equal(classifyTransaction(fixture('RENT_AND_UTILITIES_GAS_AND_ELECTRICITY',9000,'RENT_AND_UTILITIES')).kind,'spending');
 assert.equal(classifyTransaction(fixture('RENT_AND_UTILITIES_RENT',90000,'RENT_AND_UTILITIES')).kind,'rent');
 assert.equal(classifyTransaction(fixture('INCOME_SALARY',-120000,'INCOME')).kind,'income');
 const card=fixture('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',-50000,'LOAN_PAYMENTS');
 assert.equal(classifyTransaction(card,{accountTypes:{card:'credit'}}).kind,'credit_card_payment');assert.equal(classifyTransaction(card).kind,'unclassified');
 assert.equal(classifyTransaction({...card,merchant:'Apple Cash'},{accountTypes:{card:'credit'}}).kind,'unclassified');
 assert.equal(classifyTransaction(fixture('BANK_FEES_INTEREST_CHARGE',900,'BANK_FEES')).kind,'unclassified');
 assert.equal(classifyTransaction(fixture('LOAN_PAYMENTS_CAR_PAYMENT',50000,'LOAN_PAYMENTS')).kind,'unclassified');
});

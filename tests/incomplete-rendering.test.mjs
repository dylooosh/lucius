import test from'node:test';import assert from'node:assert/strict';import{snapshot,renderDaily}from'../packages/finance.mjs';import{renderMonthEnd}from'../packages/reports.mjs';
test('Incomplete coverage never becomes a reliable remaining budget or month-end result',()=>{
 const facts=snapshot({transactions:[{id:'synthetic',date:'2026-11-12',amountCents:1234,kind:'spending',pending:false}],budgetCents:253700,date:'2026-11-28',coverage:[{initialized:false}],watermark:'2026-11-01T00:00:00Z'});
 const daily=renderDaily(facts).join(' '),monthly=renderMonthEnd({...facts,provisional:true}).join(' ');
 assert.match(daily,/subtotal/);assert.match(daily,/unavailable/);assert.doesNotMatch(daily,/\$2,524\.66 remaining/);
 assert.match(monthly,/provisional/);assert.match(monthly,/performance are unavailable/);assert.doesNotMatch(monthly,/under budget|over budget/);
});

import test from 'node:test';import assert from 'node:assert/strict';
import {replyFacts,renderReply} from '../packages/reply-facts.mjs';
test('Literal braces in an untrusted display value cannot break reference parsing or trigger recursive interpolation',()=>{
 assert.equal(renderReply('Merchant: {{merchant}}.',{merchant:'Fixture {Store} {{remaining}}'}),'Merchant: Fixture {Store} {{remaining}}.');
 assert.throws(()=>renderReply('Merchant: {{merchant}.',{merchant:'Fixture'}),/invalid_fact_reference/);
});
test('Replies render only available named amounts and cannot invent a completed mutation',()=>{
 const refs=replyFacts({allocation:{rent:123400},facts:{budgetCents:234500,complete:false,spentCents:10000,remainingCents:190000}});
 assert.equal(renderReply('Rent: {{allocation.rent}}.',refs),'Rent: $1,234.00.');
 assert.throws(()=>renderReply('Left: {{remaining}}.',refs),/unknown_fact/);
 assert.throws(()=>renderReply('Left: $1,900.',refs),/unreferenced/);
 assert.throws(()=>renderReply('You spent 500 dollars.',refs),/unreferenced/);
 assert.throws(()=>renderReply('Saved your change.',refs),/uncommitted/);
 assert.throws(()=>renderReply('Saved your answer.',refs,{intent:{type:'answer_question'}}),/uncommitted/);
 assert.throws(()=>renderReply("I'll remind you tomorrow.",refs),/uncommitted_future_action/);
 assert.throws(()=>renderReply('I will check back Friday.',refs),/uncommitted_future_action/);
});
test('Stale card payment fields cannot be rendered as current amounts',()=>{
 const facts={budgetCents:100000,complete:false};
 const refs=replyFacts({facts,liabilities:[{accountId:'card',minimumPaymentCents:3000,statementBalanceCents:61500,nextPaymentDueDate:'2026-12-10',stale:false},{accountId:'old',minimumPaymentCents:9000,stale:true}]});
 assert.equal(renderReply('Minimum {{liability.card.minimum}}; statement {{liability.card.statementBalance}}; due {{liability.card.dueDate}}.',refs),'Minimum $30.00; statement $615.00; due 2026-12-10.');
 assert.throws(()=>renderReply('Minimum {{liability.old.minimum}}.',refs),/unknown_fact/);
});
test('Cached balance tokens preserve missing available amounts and exclude stale observations',()=>{
 const refs=replyFacts({facts:{budgetCents:100000,complete:false},balances:[{accountId:'checking',currency:'USD',currentCents:10000,availableCents:null,stale:false},{accountId:'old',currency:'USD',availableCents:20000,stale:true}]});
 assert.equal(renderReply('Cached current balance: {{balance.checking.current}}.',refs),'Cached current balance: $100.00.');
 assert.throws(()=>renderReply('Available: {{balance.checking.available}}.',refs),/unknown_fact/);assert.throws(()=>renderReply('Available: {{balance.old.available}}.',refs),/unknown_fact/);
});

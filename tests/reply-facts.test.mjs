import test from 'node:test';import assert from 'node:assert/strict';
import {replyFacts,renderReply} from '../packages/reply-facts.mjs';
test('Replies render only available named amounts and cannot invent a completed mutation',()=>{
 const refs=replyFacts({allocation:{rent:123400},facts:{budgetCents:234500,complete:false,spentCents:10000,remainingCents:190000}});
 assert.equal(renderReply('Rent: {{allocation.rent}}.',refs),'Rent: $1,234.00.');
 assert.throws(()=>renderReply('Left: {{remaining}}.',refs),/unknown_fact/);
 assert.throws(()=>renderReply('Left: $1,900.',refs),/unreferenced/);
 assert.throws(()=>renderReply('You spent 500 dollars.',refs),/unreferenced/);
 assert.throws(()=>renderReply('Saved your change.',refs),/uncommitted/);
 assert.throws(()=>renderReply('Saved your answer.',refs,{intent:{type:'answer_question'}}),/uncommitted/);
});
test('Stale card payment fields cannot be rendered as current amounts',()=>{
 const facts={budgetCents:100000,complete:false};
 const refs=replyFacts({facts,liabilities:[{accountId:'card',minimumPaymentCents:3000,statementBalanceCents:61500,nextPaymentDueDate:'2026-12-10',stale:false},{accountId:'old',minimumPaymentCents:9000,stale:true}]});
 assert.equal(renderReply('Minimum {{liability.card.minimum}}; statement {{liability.card.statementBalance}}; due {{liability.card.dueDate}}.',refs),'Minimum $30.00; statement $615.00; due 2026-12-10.');
 assert.throws(()=>renderReply('Minimum {{liability.old.minimum}}.',refs),/unknown_fact/);
});

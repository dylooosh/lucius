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

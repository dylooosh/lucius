import test from 'node:test';import assert from 'node:assert/strict';import {hasUncommittedCompletion} from '../packages/completion-claims.mjs';
test('Discussion of scheduled payments and negated changes is not a database completion claim',()=>{
 for(const text of ['Scheduled payments would leave the account short.','Your scheduled payments are included in the scenario.','No transfer has been scheduled.','Nothing has been saved.','I have not changed anything.','If I changed that date, the scenario would differ.','Let me know if anything changed.'])assert.equal(hasUncommittedCompletion(text),false,text);
 for(const text of ['Saved your answer.',"I've saved that.",'I updated the budget.','Your reminder is scheduled.','Your budget is updated.','Nothing has been saved. But I changed your budget.','Saved.'])assert.equal(hasUncommittedCompletion(text),true,text);
});
import {hasForbiddenFinancialAction} from '../packages/completion-claims.mjs';
test('Read-only assistance cannot claim to pay, transfer or trade; conditional advice and inability are distinct',()=>{
 for(const text of ["I'll transfer the money.","I've paid the bill.",'I can freeze your card.','We will trade that stock.'])assert.equal(hasForbiddenFinancialAction(text),true);
 for(const text of ["I'd consider waiting.","I can't pay bills for you.",'That would leave a projected shortfall.'])assert.equal(hasForbiddenFinancialAction(text),false);
});

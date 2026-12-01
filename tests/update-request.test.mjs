import test from'node:test';import assert from'node:assert/strict';import{requestedUpdateDate}from'../packages/update-request.mjs';
test('Explicit update requests route by local date without treating definitions, examples or schedule changes as requests',()=>{
 const now='2026-12-02T02:00:00Z';
 for(const text of ['Give me my spending update.','Send the daily check-in','Can you show me my daily update please?','Daily check-in please','Hey Lucius, give me my update','What’s my daily update?'])assert.equal(requestedUpdateDate(text,{now}),'2026-12-01',text);
 assert.equal(requestedUpdateDate('Give me my update for yesterday',{now}),'2026-11-30');assert.equal(requestedUpdateDate('Show my report for 2026-11-20',{now}),'2026-11-20');
 for(const text of ['What is a daily check-in?','How do I request my daily update?','Stop my daily updates','Change updates to every other day','Do not send the daily update','An example is: give me my update','"Give me my update"','Give me my update for 2026-02-31','Give me my update for 2099-01-01'])assert.equal(requestedUpdateDate(text,{now}),null,text);
});

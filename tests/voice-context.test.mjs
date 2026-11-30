import test from 'node:test';import assert from 'node:assert/strict';import {focusVoiceContext} from '../packages/voice-context.mjs';
const context={channel:'voice',voiceSession:{},history:[{direction:'inbound',content:'Earlier question'}],channelCapabilities:{},allocation:{other:200000},facts:{complete:false},classification:{complete:false,unresolved:4},balances:[{label:'Synthetic checking',availableCents:10000}],liabilities:[{label:'Synthetic card',minimumPaymentCents:2000}],questions:[{id:'purpose:owned'}],events:[{id:'owned',severity:'important',evidence:{merchant:'Synthetic store'}}],recentTransactions:[{id:'owned',merchant:'Synthetic store'}],annotations:[{transaction_id:'owned',purpose:'rent'}]};
const refs={budget:'$2,000.00','question.purpose:owned':'Was that rent?','liability.card.minimum':'$20.00'};
test('Direct summary questions retain financial facts and amounts without unrelated question queues',()=>{
 for(const message of ['What is my monthly spending target?',"What's my budget?",'What is my monthly allocation?','How much is my minimum payment?']){
  const focused=focusVoiceContext(context,refs,{message,voiceSession:{phase:'conversation'}});
  assert.equal(focused.mode,'summary',message);assert.equal(focused.context.facts,context.facts);assert.equal(focused.context.balances,context.balances);assert.equal(focused.context.liabilities,context.liabilities);
  assert.equal(focused.refs.budget,refs.budget);assert.equal(focused.refs['liability.card.minimum'],refs['liability.card.minimum']);assert.equal(focused.context.openQuestionCount,1);assert.equal(focused.refs['question.purpose:owned'],undefined);
 }
 assert.equal(context.questions.length,1);assert.equal(context.events.length,1);
});
test('Transaction details, uncertain references and committed changes retain full context',()=>{
 for(const message of ['Why did my balance change?',"What's my budget after that refund?",'That purchase was rent','Explain what is included','What is my budget and which purchases are unclassified?','What is my budget if I changed savings?'])assert.equal(focusVoiceContext(context,refs,{message,voiceSession:{phase:'conversation'}}).mode,'full',message);
 assert.equal(focusVoiceContext(context,refs,{message:'What is my budget?',voiceSession:{phase:'after_commit'}}).mode,'full');
});
test('Greetings and explicit sign-offs need conversation context rather than bank records',()=>{
 for(const voiceSession of [{phase:'opening',ownerRequested:true},{phase:'recognition_uncertain'},{phase:'conversation',mayEndCall:true}]){
  const result=focusVoiceContext(context,refs,{message:'Synthetic',voiceSession});assert.equal(result.mode,'social');assert.deepEqual(result.refs,{});assert.equal(result.context.balances,undefined);assert.equal(result.context.history[0].content,'Earlier question');
 }
 assert.equal(focusVoiceContext(context,refs,{message:'Begin the check-in',voiceSession:{phase:'opening',ownerRequested:false}}).mode,'full');
});

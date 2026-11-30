import test from 'node:test';import assert from 'node:assert/strict';import {voiceErrorCode,voiceDisconnected} from '../packages/voice-errors.mjs';
test('Voice diagnostics distinguish safe internal validation codes from disconnects without leaking error bodies',()=>{
 assert.equal(voiceErrorCode(Error('uncommitted_claim')),'uncommitted_claim');assert.equal(voiceErrorCode(Error('private response body with 1234')),'response_unavailable');
 assert.equal(voiceDisconnected({error:Error('call_ended')}),true);assert.equal(voiceDisconnected({closed:true,error:Error('speech_delivery_uncertain')}),true);assert.equal(voiceDisconnected({error:Error('inference_unavailable')}),false);
});
import {renderReply} from '../packages/reply-facts.mjs';
test('Spoken acknowledgements can describe an authoritative commit without granting unrelated completion claims',()=>{
 assert.throws(()=>renderReply('Your reminder is scheduled.',{}),/uncommitted_claim/);
 assert.equal(renderReply('Your reminder is scheduled.',{},{committedType:'create_reminder'}),'Your reminder is scheduled.');
 assert.throws(()=>renderReply('Your budget is updated.',{},{committedType:'propose_budget'}),/uncommitted_claim/);
});

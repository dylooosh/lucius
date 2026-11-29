import test from'node:test';import assert from'node:assert/strict';import{voiceOpening,validateVoiceWording}from'../packages/voice-wording.mjs';import{committedAcknowledgement}from'../packages/reply-facts.mjs';
test('Calls introduce Lucius and use first-person language with a natural committed acknowledgement',()=>{
 assert.equal(voiceOpening([{text:'Are all accounts you want Lucius to track connected?'}]),"Hey, it's Lucius. Are all accounts you want me to track connected?");
 assert.throws(()=>voiceOpening([]),/no_open_question/);
 assert.throws(()=>validateVoiceWording('Lucius needs more information.'),/invalid_voice_wording/);
 assert.equal(validateVoiceWording('I still need those accounts.'),'I still need those accounts.');
 assert.equal(committedAcknowledgement({type:'answer_question'},{channel:'voice'}),"All right, I've got that.");
});

import test from'node:test';import assert from'node:assert/strict';import{voiceOpening,validateVoiceWording}from'../packages/voice-wording.mjs';import{committedAcknowledgement}from'../packages/reply-facts.mjs';
test('Diagnostic greetings and database receipts remain distinct from generated conversation',()=>{
 assert.equal(voiceOpening([{text:'Are all accounts you want Lucius to track connected?'}]),"Hey, it's Lucius. Are all accounts you want me to track connected?");
 assert.throws(()=>voiceOpening([]),/no_open_question/);
 assert.throws(()=>validateVoiceWording('Lucius needs more information.'),/invalid_voice_wording/);
 assert.equal(validateVoiceWording("I'm Lucius."),"I'm Lucius.");
 assert.equal(validateVoiceWording('I still need those accounts.'),'I still need those accounts.');
 assert.equal(validateVoiceWording("Hey, it's Lucius. How are you?",{opening:true}),"Hey, it's Lucius. How are you?");
 assert.equal(committedAcknowledgement({type:'answer_question'},{channel:'voice'}),"All right, I've got that.");
});

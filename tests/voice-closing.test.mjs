import test from 'node:test';import assert from 'node:assert/strict';import {concernResponse,concernsPrompt} from '../packages/voice-closing.mjs';
test('The closing invites concerns and distinguishes declining from an actual question beginning with no',()=>{
 assert.equal(concernsPrompt,'Before I go, do you have any questions or concerns?');
 for(const text of ['No thanks.','All good','No, that covers it.','I’m good','Sounds good.','All set','That’s everything'])assert.equal(concernResponse(text),'done');
 for(const text of ['Yes','Yeah.','I have a concern about rent.','No, why is that balance different?'])assert.equal(concernResponse(text),text==='Yes'||text==='Yeah.'?'detail':'question');
});

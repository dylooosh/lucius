import test from 'node:test';import assert from 'node:assert/strict';import {chooseVoiceStyle,chooseVoicePhrase,styleWarmup} from '../packages/voice-style.mjs';import {voiceOpening} from '../packages/voice-wording.mjs';
test('Calls vary presentation without repeating the prior call or changing the financial question',()=>{
 const first=chooseVoiceStyle({},()=>0),second=chooseVoiceStyle(first,()=>0);
 for(const kind of Object.keys(first))assert.notEqual(first[kind],second[kind]);
 const question={text:'Was this purchase for groceries?'};
 assert.equal(voiceOpening([question],{greeting:second.greeting}),second.greeting+' '+question.text);
 assert.ok(styleWarmup(second).length<=12);assert.notEqual(chooseVoicePhrase('acknowledgement',second.acknowledgement,()=>0),second.acknowledgement);assert.ok(styleWarmup(second).every(s=>s.length<200));
});

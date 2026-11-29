import test from 'node:test';import assert from 'node:assert/strict';import {formatSpeechText} from '../packages/voice-speech.mjs';
test('Speech renders exact cents naturally without reading display decimals',()=>{
 for(const [input,output]of [['$2,000.00','two thousand dollars'],['$2,114.36','two thousand one hundred fourteen dollars and thirty-six cents'],['$0.05','five cents'],['$1.01','one dollar and one cent'],['-$120.00','minus one hundred twenty dollars'],['87.50%','eighty-seven point five percent'],['2026-11-29','November twenty-ninth']])assert.equal(formatSpeechText(input,{currentYear:2026}),output);
});
test('Spoken money preserves sentence punctuation without leaving display decimals',()=>{
 assert.equal(formatSpeechText('Your target is $2,000.00.'),'Your target is two thousand dollars.');
 assert.equal(formatSpeechText('$2,114.36, including $1.01?'),'two thousand one hundred fourteen dollars and thirty-six cents, including one dollar and one cent?');
});

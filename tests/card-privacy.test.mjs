import test from 'node:test';import assert from 'node:assert/strict';import {cardSafeText,cardSafeLabel,cardSafeContext} from '../packages/card-privacy.mjs';import {formatSpeechText} from '../packages/voice-speech.mjs';
test('Card identifiers never enter prose or speech while card names and financial amounts remain useful',()=>{
 for(const source of ['Chase Freedom ending in 4827','Capital One Savor ****4827','Discover card number 4827','Visa 4111 1111 1111 1111','Chase Freedom (4827)','Discover…4827','card4827','Capital One Savor4827']){
  assert.ok(!cardSafeText(source).includes('4827'));assert.ok(!formatSpeechText(source).includes('4827'));assert.ok(!cardSafeText(source).includes('4111'));
 }
 assert.equal(cardSafeLabel('Everyday Rewards (4827)'),'Everyday Rewards');assert.equal(cardSafeText('Your budget is $2,000.00.'),'Your budget is $2,000.00.');
 const packet=cardSafeContext({accounts:[{label:'Everyday Rewards 4827'}],history:[{content:'My card ending in 4827'}]});assert.ok(!JSON.stringify(packet).includes('4827'));
});

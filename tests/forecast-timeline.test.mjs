import test from 'node:test';import assert from 'node:assert/strict';import {forecast} from '../packages/finance.mjs';
const input={balanceCents:10000,balanceKnown:true,balanceDate:'2026-11-27',coverageConfirmed:true,through:'2026-11-30',obligations:[{id:'card',date:'2026-11-28',amountCents:15000,confirmed:true,includedInBalance:false}],income:[{id:'pay',date:'2026-11-30',amountCents:100000,confirmed:true,includedInBalance:false}]};
test('A later paycheck never hides an earlier cash shortfall or makes a transfer safe',()=>{
 const result=forecast({...input,proposedTransferCents:5000});assert.equal(result.certain,true);
 assert.equal(result.availableCents,95000);assert.equal(result.lowestCents,-5000);assert.equal(result.lowestDate,'2026-11-28');
 assert.equal(result.lowestAfterTransferCents,-10000);assert.equal(result.lowestAfterTransferDate,'2026-11-28');
 const sameDay=forecast({...input,income:[{...input.income[0],date:'2026-11-28'}]});assert.equal(sameDay.lowestCents,-5000);
});
test('Unknown schedules stay uncertain; pending debits reflected in available balance are not subtracted twice',()=>{
 assert.equal(forecast({...input,coverageConfirmed:false}).certain,false);
 assert.equal(forecast({...input,income:[{...input.income[0],confirmed:false}]}).certain,false);
 assert.equal(forecast({...input,obligations:[{...input.obligations[0],includedInBalance:undefined}]}).certain,false);
 const reflected=forecast({...input,obligations:[{...input.obligations[0],includedInBalance:true}]});assert.equal(reflected.availableCents,110000);assert.equal(reflected.lowestCents,10000);
});

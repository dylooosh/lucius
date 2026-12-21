import test from 'node:test';
import assert from 'node:assert/strict';
import {briefingFacts} from '../packages/briefing.mjs';
import {localParagraphs} from '../packages/position.mjs';
import {linkRepaidCredit} from '../packages/repaid.mjs';
test('a pending-only increase explains the change without a second monthly comparison',()=>{
 const facts={date:'2027-04-12',spentCents:30000,pendingCents:5000,budgetCents:100000,expectedCents:40000,window:{start:'2027-04-01',day:12,days:30},coverage:[]};
 const b=briefingFacts(facts,{...facts,date:'2027-04-10',pendingCents:1250},{'week.allowance':'$233.33','week.used':'50.0%','week.elapsed':'100.0%','week.gap':'$116.66 below pace'});
 assert.equal(b.display['month.used'],'35%');assert.equal(b.display['month.gap'],'$50 under pace');
 assert.equal(b.display['pending.change'],'$37.50');assert(b.required.includes('pending.change'));assert(!b.required.includes('week.elapsed'));assert(!b.required.includes('postedConsumed'));
 const line='Your appointment is at 6 p.m. Pacific. '+('word '.repeat(32)).trim();
 assert.deepEqual(localParagraphs([line]),[line]);
});
test('repaid credit membership is idempotent and rejects overpayment and cross-group duplication',async()=>{
 const groups=[{id:'g',definition:{purchases:['a'],credits:[]}}];let revisions=0;
 const tx={query:async(sql,args)=>{
  if(sql.startsWith('SELECT id'))return {rows:groups};
  if(sql.startsWith('SELECT t'))return {rows:args[1].map(id=>({data:{id,currency:'USD',amountCents:id==='a'?5000:-3000},purpose:id==='a'?'spending':'refund'}))};
  if(sql.startsWith('UPDATE'))groups[0].definition=args[2];
  if(sql.startsWith('INSERT'))revisions++;
 }};
 const link=transactionId=>linkRepaidCredit(tx,{owner:'o',transactionId,groupId:'g',version:2});
 await link('b');await link('b');assert.equal(revisions,1);
 await assert.rejects(link('c'),/exceeds/);
 groups.push({id:'other',definition:{credits:['c']}});await assert.rejects(link('c'),/invalid/);assert.equal(revisions,1);
});

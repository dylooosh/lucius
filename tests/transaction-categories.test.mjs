import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {Ledger} from '../packages/ledger.mjs';import {buildFinancialContext} from '../packages/conversation.mjs';import {localDate} from '../packages/finance.mjs';
test('Explicit owner categories change canonical breakdowns without rewriting bank data and can be revised or revoked',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
  const bank={id:'tx',date:localDate(new Date()),merchant:'Synthetic merchant',category:'General merchandise',amountCents:12000,currency:'USD',pending:false,raw:{personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',confidence_level:'HIGH'}}};
  await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','tx',$1)",[bank]);
  const ledger=new Ledger(db),apply=async(intent,key)=>{const owner=(await db.query('SELECT * FROM owners')).rows[0];return ledger.applyIntent({owner:'owner',messageId:key,providerKey:key,channel:'text',content:'Synthetic explicit category correction',expectedVersion:Number(owner.version),intent});};
  await apply({type:'annotate_transaction',transactionId:'tx',purpose:'spending',category:'Groceries'},'groceries');
  let context=await buildFinancialContext({db,owner:(await db.query('SELECT * FROM owners')).rows[0]});assert.equal(context.facts.categories.Groceries,12000);assert.equal((await db.query('SELECT data FROM transactions')).rows[0].data.category,'General merchandise');
  await apply({type:'annotate_transaction',transactionId:'tx',purpose:'spending',category:'Gifts'},'gift');
  context=await buildFinancialContext({db,owner:(await db.query('SELECT * FROM owners')).rows[0]});assert.equal(context.facts.categories.Gifts,12000);assert.equal(context.facts.categories.Groceries,undefined);
  await apply({type:'revoke_rule',ruleId:'transaction-category:tx'},'revoke');
  context=await buildFinancialContext({db,owner:(await db.query('SELECT * FROM owners')).rows[0]});assert.equal(context.facts.categories['General merchandise'],12000);assert.equal((await db.query('SELECT count(*) FROM rule_revisions')).rows[0].count,3);
  await assert.rejects(apply({type:'annotate_transaction',transactionId:'unowned',purpose:'spending',category:'Gifts'},'bad'),/invalid_transaction/);
 }finally{await db.close();}
});

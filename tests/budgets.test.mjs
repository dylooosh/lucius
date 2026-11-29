import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {budgetForDate,confirmBudget} from '../packages/budgets.mjs';
test('Private confirmation activates only the owned proposal at its effective date and preserves historical budgets',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('owner'),('other');INSERT INTO budget_versions VALUES('owner','old',200000,'2026-11-01',true,0),('owner','proposal',195000,'2026-12-01',false,1),('other','foreign',100,'2026-12-01',false,0)");
 const owner={id:'owner',settings:{spendingBudgetCents:999900}};
 assert.equal((await budgetForDate(db,owner,'2026-12-01')).amountCents,200000);
 await assert.rejects(confirmBudget(db,{owner:'owner',id:'foreign',expectedVersion:0}),/unknown_budget/);
 await assert.rejects(confirmBudget(db,{owner:'owner',id:'proposal',expectedVersion:9}),/stale/);
 assert.equal((await confirmBudget(db,{owner:'owner',id:'proposal',expectedVersion:0})).confirmed,true);
 assert.equal((await budgetForDate(db,owner,'2026-11-30')).amountCents,200000);
 assert.equal((await budgetForDate(db,owner,'2026-12-01')).amountCents,195000);
 assert.equal((await confirmBudget(db,{owner:'owner',id:'proposal',expectedVersion:0})).alreadyConfirmed,true);
 assert.equal((await budgetForDate(db,owner,'2026-10-31',{today:'2026-11-29'})).applicable,false);
 assert.equal((await db.query("SELECT count(*) FROM audit_log WHERE action='confirm_budget'")).rows[0].count,1);
 }finally{await db.close();}
});

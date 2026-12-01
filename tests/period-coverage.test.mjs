import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';import{planReply}from'../packages/conversation.mjs';
test('Classification completeness follows the report month, while an absent account still blocks complete totals',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../migrations/002_liabilities.sql',import.meta.url),'utf8'));
 await db.query('INSERT INTO owners(id,settings) VALUES($1,$2)',['owner',{spendingBudgetCents:253700,spendingBudgetEffectiveDate:'2026-11-01',accountCoverageConfirmed:true}]);
 await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now());INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','account','item','Synthetic account','{}')");
 const current={id:'current',accountId:'account',currency:'USD',date:'2026-11-12',amountCents:4321,merchant:'Synthetic cafe',pending:false,raw:{personal_finance_category:{primary:'FOOD_AND_DRINK',detailed:'FOOD_AND_DRINK_RESTAURANT',confidence_level:'HIGH'}}};
 await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','old',$1),('owner','item','current',$2)",[{...current,id:'old',date:'2025-01-10',raw:{}},current]);
 const owner=(await db.query('SELECT * FROM owners')).rows[0];
 const infer=async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({reply:'Your budget is {{budget}}.',intent_json:null})}]}]});
 const options={db,owner,infer,message:'Review the month',reportDate:'2026-11-28'};
 let result=await planReply(options);assert.equal(result.facts.complete,true);assert.equal(result.facts.spentCents,4321);assert.equal(result.context.classification.unresolved,0);
 await db.query("DELETE FROM transactions WHERE id='current'");result=await planReply(options);assert.equal(result.facts.complete,true);assert.equal(result.facts.spentCents,0);
 await db.query("UPDATE accounts SET coverage='{\"providerPresent\":false}'");result=await planReply(options);assert.equal(result.facts.complete,false);
 await db.query("UPDATE accounts SET coverage='{}'");result=await planReply(options);assert.equal(result.facts.complete,true);
 await db.query('DELETE FROM accounts');result=await planReply(options);assert.equal(result.facts.complete,false);
 }finally{await db.close();}
});

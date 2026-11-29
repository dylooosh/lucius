import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {planReply} from '../packages/conversation.mjs';import {Ledger} from '../packages/ledger.mjs';
test('Refund accounting stays provisional until an explicit policy is committed, and persists across conversations',async()=>{
 const db=new PGlite();try{
 for(const f of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:150000,spendingBudgetEffectiveDate:'2026-11-01',accountCoverageConfirmed:true}]);
 await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now());INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','account','item','Synthetic account','{}')");
 await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','refund',$1)",[{id:'refund',date:'2026-11-20',amountCents:-2500,pending:false,merchant:'Synthetic refund'}]);
 await db.exec("INSERT INTO transaction_annotations VALUES('owner','refund','refund','fixture',1)");
 const infer=async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({reply:'I can review the available records.',intent_json:null})}]}]});
 const inspect=async()=>planReply({db,owner:(await db.query('SELECT * FROM owners')).rows[0],reportDate:'2026-11-29',infer,message:'Review the current month'});
 assert.equal((await inspect()).facts.complete,false);
 await new Ledger(db).applyIntent({owner:'owner',messageId:'policy',providerKey:'policy',channel:'text',content:'Use the month the refund posts',expectedVersion:0,intent:{type:'answer_question',questionId:'onboarding:refund-policy',answer:'Month the refund posts',refundPolicy:'posting_month'}});
 const result=await inspect();assert.equal(result.facts.complete,true);assert.equal(result.facts.spentCents,-2500);assert.equal(result.facts.refundPolicy,'posting_month');
 }finally{await db.close();}
});

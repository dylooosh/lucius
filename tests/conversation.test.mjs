import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';
import{Ledger}from'../packages/ledger.mjs';import{planReply,commitReply,buildFinancialContext}from'../packages/conversation.mjs';import{ensureQuestions}from'../packages/questions.mjs';import{classifyTransaction}from'../packages/classification.mjs';import{localDate}from'../packages/finance.mjs';
test('A transaction answer changes canonical classification across conversations; routine rules are reversible and never classify money',async()=>{
 const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../migrations/002_liabilities.sql',import.meta.url),'utf8'));
 const settings={spendingBudgetCents:253700,monthlyAllocationCents:{rent:123900}};
 await db.query('INSERT INTO owners(id,settings) VALUES($1,$2)',['owner',settings]);await db.query("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now())");
 const tx={id:'tx',date:localDate(new Date()),merchant:'Example Cash',amountCents:9000,pending:false,currency:'USD'};
 await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','tx',$1)",[tx]);
 const ledger=new Ledger(db);await ensureQuestions(db,'owner',[classifyTransaction(tx)]);
 await ledger.applyIntent({owner:'owner',messageId:'m1',providerKey:'test1',channel:'text',content:'That was groceries',expectedVersion:0,intent:{type:'answer_question',questionId:'purpose:tx',answer:'Groceries',purpose:'spending'}});
 let captured;
 const owner=(await db.query("SELECT * FROM owners WHERE id='owner'")).rows[0];
 const infer=async(_,request)=>{captured=JSON.parse(request.input[1].content);return{output:[{content:[{type:'output_text',text:JSON.stringify({reply:'Reconciliation is incomplete.',intent_json:null})}]}]};};
 await planReply({db,owner,message:'What was that payment?',infer});
 assert.equal(captured.data.recentTransactions[0].kind,'spending');assert.equal(captured.data.questions.some(q=>q.id==='purpose:tx'),false);assert.equal(captured.data.resolvedAnswers[0].answer,'Groceries');
 await assert.rejects(ledger.applyIntent({owner:'owner',messageId:'bad',providerKey:'bad',channel:'text',content:'Hide unknown merchant',expectedVersion:1,intent:{type:'save_routine_rule',merchant:'Unknown',effectiveDate:tx.date}}),/invalid_rule/);
 await ledger.applyIntent({owner:'owner',messageId:'m2',providerKey:'test2',channel:'text',content:'Stop routine questions for Example Cash',expectedVersion:1,intent:{type:'save_routine_rule',merchant:'Example Cash',effectiveDate:tx.date}});
 const rules=(await db.query('SELECT * FROM rules')).rows;assert.equal(rules[0].definition.criticalEventsUnaffected,true);
 const next={...tx,id:'tx2'};await ensureQuestions(db,'owner',[classifyTransaction(next)],{rules});assert.equal((await db.query("SELECT id FROM questions WHERE id='purpose:tx2'")).rows.length,0);
 assert.equal(classifyTransaction(next).kind,'unclassified');
 await ledger.applyIntent({owner:'owner',messageId:'m3',providerKey:'test3',channel:'voice',content:'Revoke it',expectedVersion:2,intent:{type:'revoke_rule',ruleId:rules[0].id}});
 await ensureQuestions(db,'owner',[classifyTransaction(next)],{rules:(await db.query('SELECT * FROM rules')).rows});assert.equal((await db.query("SELECT state FROM questions WHERE id='purpose:tx2'")).rows[0].state,'open');
 assert.equal((await db.query('SELECT count(*) FROM rule_revisions')).rows[0].count,2);await db.close();
});

test('A classification commit never delivers financial facts computed before that commit',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../migrations/002_liabilities.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner','{}')");
 await db.query("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
 const tx={id:'tx',date:localDate(new Date()),merchant:'Synthetic merchant',amountCents:9000,pending:false,currency:'USD'};
 await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','tx',$1)",[tx]);
 await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','msg','synthetic','text','inbound','Groceries')");
 const owner=(await db.query("SELECT * FROM owners WHERE id='owner'")).rows[0];
 await commitReply({db,ledger:new Ledger(db),owner,messageId:'msg',key:'reply:synthetic',reply:'Your spending is $0.00.',intent:{type:'annotate_transaction',transactionId:'tx',purpose:'spending'}});
 assert.deepEqual((await db.query('SELECT payload FROM outbox')).rows[0].payload.bubbles,['Saved the transaction note.']);
 assert.equal((await db.query('SELECT purpose FROM transaction_annotations')).rows[0].purpose,'spending');
 }finally{await db.close();}
});
test('A purchase explanation survives beyond recent chat, and individual observed amounts remain answerable during incomplete reconciliation',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
  const tx={id:'remembered',date:localDate(new Date()),merchant:'Synthetic merchant',amountCents:12345,pending:false,currency:'USD',raw:{personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',confidence_level:'HIGH'}}};
  await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','remembered',$1)",[tx]);
  await new Ledger(db).applyIntent({owner:'owner',messageId:'original-note',providerKey:'original-note',channel:'text',content:'That was a Christmas gift for my brother.',expectedVersion:0,intent:{type:'annotate_transaction',transactionId:'remembered',purpose:'spending'}});
  await db.exec("UPDATE messages SET created_at=now()-interval '1 day' WHERE id='original-note'");
  for(let n=0;n<25;n++)await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner',$1,$1,'text','inbound','Unrelated synthetic conversation')",['later-'+n]);
  let packet;const owner=(await db.query('SELECT * FROM owners')).rows[0];
  const plan=await planReply({db,owner,message:'What was that purchase for?',infer:async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['That entry was {{transaction.remembered.amount}}.'],question_ids:[],intent_json:null})}]}]};}});
  assert.equal(plan.reply,'That entry was $123.45.');assert.ok(packet.data.annotations.some(a=>a.explanation==='That was a Christmas gift for my brother.'));assert.ok(packet.data.history.every(h=>!h.content.includes('Christmas')));assert.equal(packet.data.facts.complete,false);
 }finally{await db.close();}
});


test('An older unresolved payment retains identifying facts beyond the recent transaction limit',async()=>{
 const db=new PGlite();try{
 for(const f of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:200000}]);await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item')");
 for(let i=0;i<42;i++){const id=i===41?'older-transfer':'newer-'+i;await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item',$1,$2)",[id,{id,date:i===41?'2026-11-02':'2026-11-30',merchant:i===41?'Synthetic Apple Cash':'Synthetic shop',amountCents:i===41?30000:100,currency:'USD',pending:false,category:'GENERAL_MERCHANDISE',raw:{personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',confidence_level:'HIGH'}}}]);}
 const built=await buildFinancialContext({db,owner:(await db.query('SELECT * FROM owners')).rows[0],reportDate:'2026-11-30'});
 assert.equal(built.context.recentTransactions.some(t=>t.id==='older-transfer'),false);assert.equal(built.context.spendingReview.entries.find(t=>t.id==='older-transfer').date,'2026-11-02');assert.equal(built.refs['transaction.older-transfer.amount'],'$300.00');
 }finally{await db.close();}
});

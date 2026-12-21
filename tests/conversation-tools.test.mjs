import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{planReply,commitReply,buildFinancialContext}from'../packages/conversation.mjs';import{Ledger}from'../packages/ledger.mjs';import{checkModelCooldown,inferenceFailureCode}from'../packages/model-health.mjs';import{workerFailureCode}from'../packages/worker-recovery.mjs';
async function fixture(){const db=new PGlite();for(const f of ['001_core.sql','002_liabilities.sql','004_provider_incidents.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:200000,spendingBudgetEffectiveDate:'2026-11-01',reportSchedule:{everyDays:2,anchorDate:'2026-11-30'}}]);await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item');INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','card','item','Synthetic card','{\"type\":\"credit\"}')");for(const [id,merchant,amountCents]of [['purchase','Example Market',20000],['credit','ZELLE FROM SAMPLE PERSON ON 11/10 Example Market',-5000]])await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item',$1,$2)",[id,{id,merchant,amountCents,accountId:'card',date:'2026-11-10',currency:'USD',pending:false,category:'GENERAL_MERCHANDISE',raw:{personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',confidence_level:'HIGH'}}}]);return db;}
const response=value=>({output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const read={type:'analyze_transactions',left:{from:'2026-11-01',through:'2026-11-30',merchant:'Example Market',metric:'debits'},right:{from:'2026-11-01',through:'2026-11-30',counterparty:'Sample Person',descriptionAny:['Example Market'],metric:'credits'}};
test('A direct update request enters the report pipeline before GPT and refreshes the bank version once',async()=>{
 const db=await fixture();try{const owner=(await db.query('SELECT * FROM owners')).rows[0];let calls=0,refreshes=0;
 const plan=await planReply({db,owner,message:'Give me my spending update for 2026-11-30',refreshForReport:async()=>{refreshes++;await db.query("UPDATE owners SET version=version+1 WHERE id='owner'");},infer:async()=>{calls++;return response({bubbles:['Evening. {{postedSubtotal}} of {{budget}}.','{{month.used}} used, {{calendar}} elapsed, {{month.gap}}. Week {{week.posted}} of {{week.allowance}}, {{week.used}}, {{week.gap}}.'],question_ids:[],intent_json:null});}});
 assert.equal(calls,1);assert.equal(refreshes,1);assert.equal(plan.sourceVersion,1);assert.equal(plan.reportContext.ownerRequested,true);assert.equal(plan.reportContext.date,'2026-11-30');
 }finally{await db.close();}
});
test('A simple reminder uses a small request packet and no financial fact references',async()=>{
 const db=await fixture();try{const owner=(await db.query('SELECT * FROM owners')).rows[0];let packet,system;
 const plan=await planReply({db,owner,message:'Remind me to review my phone bill later today around 2pm',channelCapabilities:{remindersEnabled:true},infer:async(_a,r)=>{packet=JSON.parse(r.input[1].content);system=r.input[0].content;return response({bubbles:[],question_ids:[],intent_json:JSON.stringify({type:'create_reminder',text:'Review phone bill',dueAt:'2026-12-01T14:00:00-08:00',timeConfirmed:true})});}});
 assert.equal(plan.textContextMode,'reminder');assert.equal(plan.intent.type,'create_reminder');assert.equal(packet.data.facts,undefined);assert.deepEqual(packet.renderFacts,{});assert.equal(system.includes('analyze_transactions'),false);assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,0);
 }finally{await db.close();}
});
test('A saved answer resumes the causally linked calculation even after unrelated analysis requests',async()=>{
 const db=await fixture();try{let owner=(await db.query('SELECT * FROM owners')).rows[0],calls=0;const request={...read,right:{...read.right,purposes:['refund']}};
 const plan=await planReply({db,owner,message:'What is my net Example Market cost?',reportDate:'2026-11-30',infer:async()=>response(++calls===1?{bubbles:[],question_ids:[],intent_json:JSON.stringify(request)}:{bubbles:['Were the credits from Sample Person reimbursements?'],question_ids:['purpose:credit'],intent_json:null})});
 await commitReply({db,owner,messageId:null,key:'reply:original-query',...plan});
 for(let i=0;i<4;i++)await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner',$1,$1,'text',$2)",['unrelated-'+i,{analysisRequest:{query:'Unrelated query',questionIds:['other'],intents:[],requestedAt:'2099-01-01T00:00:00Z'}}]);
 await new Ledger(db).applyIntent({owner:'owner',messageId:'answer',providerKey:'answer',channel:'text',content:'Yes',expectedVersion:0,intent:{type:'answer_question',questionId:'purpose:credit',answer:'Reimbursement for Example Market',purpose:'refund'},queueAcknowledgement:false});
 owner=(await db.query('SELECT * FROM owners')).rows[0];let packet;
 await planReply({db,owner,message:'Yes',reportDate:'2026-11-30',conversationPhase:'after_commit',committedChange:{type:'answer_question',questionId:'purpose:credit'},infer:async(_a,r)=>{packet=JSON.parse(r.input[1].content);return response({bubbles:['Thank you.'],question_ids:[],intent_json:null});}});
 assert.equal(packet.data.recentAnalyses.length,1);assert.equal(packet.data.recentAnalyses[0].query,'What is my net Example Market cost?');assert.equal(packet.data.recentAnalyses[0].intents[0].right.purposes[0],'refund');
 }finally{await db.close();}
});
test('GPT can request a full-history calculation, receive exact facts and answer without writing or leaking sheet commands into conversation',async()=>{
 const db=await fixture();try{await db.exec("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','sheet','sheet-key','sheet','inbound','{\"note\":\"Synthetic edit\"}')");const owner=(await db.query('SELECT * FROM owners')).rows[0];let calls=0,packet;
 const infer=async(_auth,req)=>{packet=JSON.parse(req.input[1].content);calls++;return response(calls===1?{bubbles:[],question_ids:[],intent_json:JSON.stringify(read)}:{bubbles:['Your requested difference is {{analysis.0.difference}}.'],question_ids:[],intent_json:null});};
 const plan=await planReply({db,owner,message:'What did those purchases cost after repayments?',reportDate:'2026-11-30',infer});assert.equal(calls,2);assert.equal(plan.reply,'Your requested difference is $150.00.');assert.equal(packet.data.transactionHistory.from,'2026-11-10');assert.equal(packet.data.transactionHistory.count,2);assert.ok(packet.data.history.every(m=>m.channel!=='sheet'));assert.equal(packet.data.transactionAnalysis[0].left.count,1);assert.equal(plan.analysisRequest.intents[0].type,'analyze_transactions');
 assert.equal((await db.query('SELECT version FROM owners')).rows[0].version,0);assert.equal((await db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);
 }finally{await db.close();}
});
test('On-demand updates use the daily fact contract and retain the saved regular-report cadence',async()=>{
 const db=await fixture();try{const owner=(await db.query('SELECT * FROM owners')).rows[0];let calls=0;
 const infer=async()=>response(++calls===1?{bubbles:[],question_ids:[],intent_json:JSON.stringify({type:'request_update',date:'2026-11-30'})}:{bubbles:['Evening. {{postedSubtotal}} of {{budget}}.','{{month.used}} used, {{calendar}} elapsed, {{month.gap}}. Week {{week.posted}} of {{week.allowance}}, {{week.used}}, {{week.gap}}.'],question_ids:[],intent_json:null});
 const plan=await planReply({db,owner,message:'Review my position for the specified past reporting date',infer});assert.equal(calls,2);assert.equal(plan.reportContext.ownerRequested,true);assert.equal(plan.reportContext.phase,'daily');assert.equal(plan.reportContext.date,'2026-11-30');
 await commitReply({db,owner,messageId:null,key:'reply:requested-report',...plan});const payload=(await db.query('SELECT payload FROM outbox')).rows[0].payload;assert.equal(payload.ledgerVersion,0);assert.equal(payload.reportContext.ownerRequested,true);assert.equal((await db.query('SELECT settings FROM owners')).rows[0].settings.reportSchedule.everyDays,2);assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,0);
 }finally{await db.close();}
});
test('An on-demand update refreshes bank data through its trusted host hook and returns the refreshed ledger version for delivery',async()=>{
 const db=await fixture();try{const owner=(await db.query('SELECT * FROM owners')).rows[0];let calls=0,refreshes=0;
 const plan=await planReply({db,owner,message:'Review my position for that earlier reporting date',refreshForReport:async()=>{refreshes++;await db.query("UPDATE owners SET version=version+1 WHERE id='owner'");},infer:async()=>response(++calls===1?{bubbles:[],question_ids:[],intent_json:JSON.stringify({type:'request_update',date:'2026-11-30'})}:{bubbles:['Evening. {{postedSubtotal}} of {{budget}}.','{{month.used}} used, {{calendar}} elapsed, {{month.gap}}. Week {{week.posted}} of {{week.allowance}}, {{week.used}}, {{week.gap}}.'],question_ids:[],intent_json:null})});
 assert.equal(refreshes,1);assert.equal(plan.sourceVersion,1);assert.equal(plan.reportContext.ownerRequested,true);
 await assert.rejects(commitReply({db,owner,messageId:null,key:'reply:old-owner',...plan}),/stale_version/);
 await commitReply({db,owner:(await db.query('SELECT * FROM owners')).rows[0],messageId:null,key:'reply:fresh-owner',...plan});assert.equal((await db.query('SELECT payload FROM outbox')).rows[0].payload.ledgerVersion,1);
 }finally{await db.close();}
});
test('Saving and revoking an explicit reimbursement pattern changes canonical classification without rewriting bank records',async()=>{
 const db=await fixture();try{const ledger=new Ledger(db),intent={type:'save_reimbursement_rule',counterparty:'Sample Person',paymentMethod:'zelle',merchantTokens:['Example Market'],effectiveDate:'2026-11-01',confirmed:true};
 await ledger.applyIntent({owner:'owner',messageId:'rule-source',providerKey:'rule-source',channel:'text',content:'Those merchant-note Zelles are reimbursements; use that pattern.',expectedVersion:0,intent,queueAcknowledgement:false});
 let owner=(await db.query('SELECT * FROM owners')).rows[0],built=await buildFinancialContext({db,owner,reportDate:'2026-11-30'});assert.equal(built.transactions.find(t=>t.id==='credit').kind,'refund');assert.equal(built.facts.spentCents,15000);const rule=(await db.query("SELECT id FROM rules WHERE definition->>'action'='reimbursement_rule'")).rows[0];
 await ledger.applyIntent({owner:'owner',messageId:'revoke',providerKey:'revoke',channel:'text',content:'Stop using that pattern.',expectedVersion:1,intent:{type:'revoke_rule',ruleId:rule.id},queueAcknowledgement:false});owner=(await db.query('SELECT * FROM owners')).rows[0];built=await buildFinancialContext({db,owner,reportDate:'2026-11-30'});assert.equal(built.transactions.find(t=>t.id==='credit').kind,'unclassified');assert.equal((await db.query("SELECT data FROM transactions WHERE id='credit'")).rows[0].data.amountCents,-5000);
 }finally{await db.close();}
});
test('A sharing-limit code is treated as a usage limit without HTTP status, and cooldown does not extend itself or assume a reset time',async()=>{
 const db=await fixture();try{assert.equal(inferenceFailureCode({providerCode:'subscription_sharing_usage_limit_exceeded'}),'model_rate_limited');assert.equal(workerFailureCode({code:'inference_unavailable',providerCode:'subscription_sharing_usage_limit_exceeded'}),'model_rate_limited');
 await db.query("INSERT INTO provider_incidents(owner_id,provider,error_class,last_failed_at) VALUES('owner','chatgpt','model_rate_limited','2026-11-30T20:00:00Z')");await assert.rejects(checkModelCooldown(db,'owner',{now:Date.parse('2026-11-30T20:05:00Z')}),/inference_cooldown/);await checkModelCooldown(db,'owner',{now:Date.parse('2026-11-30T20:16:00Z')});assert.equal(new Date((await db.query('SELECT last_failed_at FROM provider_incidents')).rows[0].last_failed_at).toISOString(),'2026-11-30T20:00:00.000Z');
 }finally{await db.close();}
});

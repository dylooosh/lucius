import test from 'node:test';import assert from 'node:assert/strict';
import {snapshot} from '../packages/finance.mjs';import {reportInsights} from '../packages/report-insights.mjs';import {replyFacts,renderReply} from '../packages/reply-facts.mjs';import {materialReportChange} from '../packages/reports.mjs';
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {planReply} from '../packages/conversation.mjs';
const coverage=[{initialized:true,ingestedAt:'2026-12-01T18:00Z',providerUpdatedAt:'2026-12-01T17:00Z',stale:false}];
const purchase=(id,amountCents,category='Groceries',extra={})=>({id,amountCents,category,date:'2026-11-20',merchant:'Synthetic merchant',kind:'spending',pending:false,knownAtBaseline:true,...extra});
const make=(transactions,extra={})=>snapshot({transactions,budgetCents:100000,date:'2026-11-30',coverage,watermark:'2026-11-29T00:00Z',...extra});
test('Period insights rank eligible net categories and purchases without promoting old charges to new alerts',()=>{
 const txs=[purchase('food',30000),purchase('dining',12000,'Dining'),purchase('refund',-2000,'Dining',{kind:'refund'}),purchase('pending',80000,'Dining',{pending:true}),purchase('rent',200000,'Rent',{kind:'rent'}),purchase('removed',90000,'Dining',{removed:true}),purchase('december',80000,'Dining',{date:'2026-12-01'})];
 const facts=make(txs),insights=reportInsights({transactions:txs,facts,now:'2026-12-01T18:00Z'});
 assert.deepEqual(insights.rankedCategories.map(c=>[c.category,c.netCents]),[['Groceries',30000],['Dining',10000]]);
 assert.deepEqual(insights.largestPurchases.map(t=>t.id),['food','dining']);assert.equal(insights.largestPurchases[0].knownAtBaseline,true);assert.equal(insights.largestPurchases[0].budgetShareBps,3000);
 assert.equal(insights.refundCreditsCents,2000);assert.equal(insights.budgetVarianceCents,-60000);assert.equal(insights.paceDeviationCents,-60000);
 assert.deepEqual(facts.newPurchases,[]);
});
test('Comparisons require two reconciled closed periods and identify the issued baseline version',()=>{
 const txs=[purchase('current',30000)],facts=make(txs),old=make([purchase('old',20000,'Groceries',{date:'2026-10-20'})],{date:'2026-10-31'});
 const prior={facts:old,version:2,created_at:'2026-11-03T18:00Z'};
 const compare=(patch={})=>reportInsights({transactions:txs,facts,previousReport:prior,now:'2026-12-01T18:00Z',...patch});
 const result=compare();assert.equal(result.comparison.totalChangeCents,10000);assert.equal(result.comparison.categoryChanges[0].changeCents,10000);assert.equal(result.comparison.previousReportVersion,2);assert.equal(result.comparison.basis,'previously_reported_closed_month');
 assert.equal(compare({now:'2026-11-30T18:00Z'}).comparison.available,false);
 assert.equal(compare({previousReport:{...prior,facts:{...old,complete:false}}}).comparison.available,false);
 assert.equal(compare({previousReport:{...prior,facts}}).comparison.available,false);
 assert.equal(compare({facts:{...facts,complete:false}}).budgetVarianceCents,null);
 assert.equal(compare({facts:{...facts,complete:false}}).comparison.available,false);
});
test('Provisional categories and arbitrary mismatched transaction evidence cannot supply finalized monetary prose',()=>{
 const txs=[purchase('x',20000)],facts={...make(txs),complete:false};facts.insights=reportInsights({transactions:txs,facts});
 assert.equal(facts.insights.status,'provisional');
 const refs=replyFacts({facts});assert.equal(refs['report.knownCategory.0'],'$200.00');assert.equal(refs['report.knownPurchase.0'],'$200.00');assert.throws(()=>renderReply('The highest category was {{report.category.0}}.',refs),/unknown_fact_reference/);
 assert.throws(()=>reportInsights({transactions:[],facts}),/missing_report_transaction/);
 assert.throws(()=>reportInsights({transactions:[txs[0],txs[0]],facts}),/ambiguous_report_transaction/);
 assert.throws(()=>reportInsights({transactions:txs,facts:{...facts,spentCents:999}}),/report_total_mismatch/);
 const complete={...facts,complete:true};complete.insights=reportInsights({transactions:txs,facts:complete});
 assert.equal(renderReply('The highest category was {{report.category.0}}.',replyFacts({facts:complete})),'The highest category was $200.00.');
});
test('A material category correction is detected even when net spending did not change',()=>{
 const before={spentCents:40000,complete:true,budgetCents:100000,categories:{Groceries:30000,Dining:10000}};
 const after={...before,categories:{Groceries:10000,Dining:30000}};
 assert.equal(materialReportChange(before,after,10000),true);assert.equal(materialReportChange(before,after,30000),false);assert.equal(materialReportChange(before,after,undefined),false);
});
test('Conversational review receives calculated facts and compares only against an issued reconciled review',async()=>{
 const db=new PGlite();try{
  for(const name of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000,spendingBudgetEffectiveDate:'2026-08-01',accountCoverageConfirmed:true,refundPolicy:'posting_month'}]);
  await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now());INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','account','item','Synthetic account','{}')");
  const tx=purchase('current',30000,'Groceries',{date:'2026-10-20',accountId:'account',currency:'USD',raw:{personal_finance_category:{primary:'GROCERIES',detailed:'GROCERIES',confidence_level:'HIGH'}}});
  await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item','current',$1)",[tx]);
  const previous={...make([purchase('prior',20000,'Groceries',{date:'2026-09-20'})],{date:'2026-09-30'}),refundPolicy:'posting_month'};
  await db.query("INSERT INTO finance_snapshots(owner_id,id,period_key,version,facts) VALUES('owner','previous','month-end:2026-09',1,$1)",[previous]);
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner','review','month-end:2026-09','text',$1)",[{snapshotId:'previous',bubbles:['Synthetic review']}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0];let captured;
  const infer=async(_auth,request)=>{captured=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({reply:'Groceries: {{report.category.0}}.',intent_json:null})}]}]};};
  const args={db,owner,message:'Review the closed month',reportDate:'2026-10-31',infer};
  let plan=await planReply(args);assert.equal(plan.reply,'Groceries: $300.00.');assert.equal(plan.facts.insights.comparison.available,false);
  await db.query("UPDATE outbox SET state='sent',provider_id='synthetic' WHERE id='review'");
  plan=await planReply(args);assert.equal(plan.facts.insights.comparison.available,true);assert.equal(captured.data.facts.insights.comparison.totalChangeCents,10000);assert.equal(captured.renderFacts['report.previous.totalChange'],'$100.00');assert.equal(captured.data.facts.insights.largestPurchases[0].knownAtBaseline,true);
 }finally{await db.close();}
});

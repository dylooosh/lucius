import test from'node:test';import assert from'node:assert/strict';
import{analyzeTransactions,analysisRefs}from'../packages/transaction-analysis.mjs';
const accounts=[{id:'card',label:'Synthetic card'},{id:'checking',label:'Synthetic checking'}];
const tx=(id,merchant,amountCents,kind='spending',extra={})=>({id,date:'2026-11-10',merchant,amountCents,kind,accountId:'card',pending:false,currency:'USD',...extra});
const selector={from:'2026-11-01',through:'2026-11-30'};
test('Accounts with the same product label remain separate in account breakdowns',()=>{
 const sameNames=[{id:'a',label:'Synthetic rewards'},{id:'b',label:'Synthetic rewards'}],transactions=[tx('first','Shop',100,'spending',{accountId:'a'}),tx('second','Shop',200,'spending',{accountId:'b'})];
 const result=analyzeTransactions({transactions,accounts:sameNames,intent:{type:'analyze_transactions',left:selector,groupBy:'account'}});assert.equal(result.left.groups.length,2);assert.deepEqual(new Set(result.left.groups.map(g=>g.accountId)),new Set(['a','b']));assert.deepEqual(result.left.groups.map(g=>g.netCents).sort((a,b)=>a-b),[100,200]);
});
test('Merchant purchases minus received reimbursements uses all matching rows, keeps pending and merchant refunds distinct, and never mutates records',()=>{
 const transactions=[tx('p','Example Market',20000),tx('p2','Example Market',10000),tx('r','ZELLE FROM SAMPLE PERSON ON 11/10 Example Market',-8000,'refund',{accountId:'checking'}),tx('pending','Example Market',5000,'spending',{pending:true}),tx('merchant-refund','Example Market',-1000,'refund'),tx('removed','Example Market',90000,'spending',{removed:true}),tx('other','Other shop',500)];
 const original=structuredClone(transactions),intent={type:'analyze_transactions',left:{...selector,merchant:'Example Market',direction:'debit',metric:'debits'},right:{...selector,counterparty:'Sample Person',descriptionAny:['Example Market'],purposes:['refund'],metric:'credits'}};
 const r=analyzeTransactions({transactions,accounts,intent});assert.equal(r.left.count,2);assert.equal(r.left.valueCents,30000);assert.equal(r.right.valueCents,8000);assert.equal(r.differenceCents,22000);assert.equal(analysisRefs(r,0)['analysis.0.difference'],'$220.00');assert.deepEqual(transactions,original);
 const net=analyzeTransactions({transactions,accounts,intent:{type:'analyze_transactions',left:{...selector,merchant:'Example Market'},groupBy:'merchant'}});assert.equal(net.left.netCents,29000);assert.equal(net.left.count,3);
});
test('A display row limit never truncates the total; invalid ownership, SQL/code properties, dates and arbitrary regex are rejected',()=>{
 const transactions=Array.from({length:80},(_,i)=>tx('p'+i,'Store',100));
 const result=analyzeTransactions({transactions,accounts,intent:{type:'analyze_transactions',left:selector}});assert.equal(result.left.netCents,8000);assert.equal(result.left.rows.length,50);assert.equal(result.left.rowsTruncated,true);
 for(const left of [{...selector,accountId:'foreign'},{...selector,sql:'SELECT *'},{...selector,merchant:{regex:'.*'}},{...selector,from:'2026-02-31'}])assert.throws(()=>analyzeTransactions({transactions,accounts,intent:{type:'analyze_transactions',left}}));
 const empty=analyzeTransactions({transactions,accounts,intent:{type:'analyze_transactions',left:{...selector,merchant:'No matching merchant'}}});assert.equal(empty.left.count,0);assert.equal(empty.left.netCents,0);
});

import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';
import{Ledger}from'../packages/ledger.mjs';import{sheetLedgerSnapshot,transactionSheetRow,readSheetCommands,applySheetCommands,sheetRevision}from'../packages/sheet-ledger.mjs';import{syncLedgerSheet}from'../packages/sheet-sync.mjs';
const value=v=>({userEnteredValue:typeof v==='boolean'?{boolValue:v}:typeof v==='number'?{numberValue:v}:{stringValue:String(v??'')}});
const grid=rows=>rows.map(row=>({values:row.map(value)}));
async function fixture(){const db=new PGlite();for(const f of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:200000,refundPolicy:'posting_month'}]);await db.exec("INSERT INTO plaid_items(owner_id,id) VALUES('owner','item'); INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','a','item','Synthetic card','{\"type\":\"credit\"}')");
for(const [id,amount]of [['purchase',12300],['credit',-1200]])await db.query("INSERT INTO transactions(owner_id,item_id,id,data) VALUES('owner','item',$1,$2)",[id,{id,accountId:'a',merchant:'Synthetic merchant',date:'2026-11-02',currency:'USD',amountCents:amount,pending:false,category:'GENERAL_MERCHANDISE',raw:{personal_finance_category:{primary:'GENERAL_MERCHANDISE',detailed:'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE',confidence_level:'HIGH'}}}]);return{db,ledger:new Ledger(db),owner:(await db.query('SELECT * FROM owners')).rows[0]};}
test('Sheet corrections enter the canonical ledger, preserve bank facts, close review and remain idempotent after a lost sync acknowledgement',async()=>{
 const f=await fixture();try{const snapshot=await sheetLedgerSnapshot(f.db,f.owner,{date:'2026-11-30'}),t=snapshot.transactions.find(t=>t.id==='credit'),r=transactionSheetRow(t,snapshot.asOf);r[8]='Refund';r[9]='Returned goods';r[10]='Returned part of a synthetic order';r[11]=true;const rows=readSheetCommands(grid([r]));
 let result=await applySheetCommands({...f,snapshot,rows,sheetIdentity:'synthetic-sheet'});assert.equal(result.statuses.get(7),'Saved');
 let owner=(await f.db.query('SELECT * FROM owners')).rows[0],fresh=await sheetLedgerSnapshot(f.db,owner,{date:snapshot.date});let changed=fresh.transactions.find(t=>t.id==='credit');assert.equal(changed.purpose,'refund');assert.equal(changed.category,'Returned goods');assert.equal(changed.note,'Returned part of a synthetic order');assert.notEqual(sheetRevision(changed),sheetRevision(t));assert.equal((await f.db.query("SELECT data FROM transactions WHERE id='credit'")).rows[0].data.amountCents,-1200);
 // Retry the exact command without its local state, as after a process crash.
 result=await applySheetCommands({...f,owner,snapshot:fresh,rows,sheetIdentity:'synthetic-sheet'});assert.equal(result.statuses.get(7),'Saved');assert.equal((await f.db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,1);assert.equal((await f.db.query('SELECT count(*) FROM outbox')).rows[0].count,0);
 result=await applySheetCommands({...f,owner,snapshot:fresh,rows,state:result.state,sheetIdentity:'synthetic-sheet'});assert.equal(result.statuses.get(7),'Saved');assert.equal((await f.db.query('SELECT count(*) FROM audit_log')).rows[0].count,1);
 }finally{await f.db.close();}
});
test('Stale edits, unknown or duplicated rows, formulas and incompatible payment directions cannot silently change the ledger',async()=>{
 const f=await fixture();try{const snapshot=await sheetLedgerSnapshot(f.db,f.owner,{date:'2026-11-30'}),t=snapshot.transactions.find(t=>t.id==='purchase'),r=transactionSheetRow(t,snapshot.asOf);r[8]='Refund';r[11]=true;
 let result=await applySheetCommands({...f,snapshot,rows:readSheetCommands(grid([r])),sheetIdentity:'fixture'});assert.match(result.statuses.get(7),/direction/);
 r[8]='Everyday spending';r[16]='stale';result=await applySheetCommands({...f,snapshot,rows:readSheetCommands(grid([r])),sheetIdentity:'fixture'});assert.match(result.statuses.get(7),/Conflict/);
 r[16]=sheetRevision(t);assert.ok(readSheetCommands(grid([r,r])).every(r=>r.error.startsWith('Duplicate')));
 const formula=grid([r]);formula[0].values[10]={userEnteredValue:{formulaValue:'=IMPORTDATA("https://example.invalid/")'}};assert.match(readSheetCommands(formula)[0].error,/Formulas/);
 r[15]='foreign';result=await applySheetCommands({...f,snapshot,rows:readSheetCommands(grid([r])),sheetIdentity:'fixture'});assert.match(result.statuses.get(7),/Unknown/);assert.equal((await f.db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);
 }finally{await f.db.close();}
});
test('An outbound refresh never overwrites editable cells and reordered rows retain owned record identity',async()=>{
 const f=await fixture();try{const snapshot=await sheetLedgerSnapshot(f.db,f.owner,{date:'2026-11-30'});const values=snapshot.transactions.slice().reverse().map(t=>transactionSheetRow(t,snapshot.asOf));values[0][10]='Unsubmitted draft';let state=null;const writes=[];const ids={Overview:11,Transactions:12,Accounts:13};
 const client={id:'fixture',metadata:async()=>({sheets:Object.entries(ids).map(([title,sheetId])=>({properties:{title,sheetId,gridProperties:{rowCount:1000}},...(title==='Transactions'?{tables:[{name:'LuciusTransactions',tableId:'table',range:{sheetId,startRowIndex:5,endRowIndex:8,startColumnIndex:1,endColumnIndex:18}}]}:{})}))}),readTransactions:async()=>({headers:['Date','Merchant','Amount (USD)','Account','Purpose','Category','Note','Review','Edit purpose','Edit category','Edit note','Apply','Edit result','Last synced','Status','Record ID','Revision'],rows:grid(values)}),batch:async requests=>writes.push(...requests)};
 const stateStore={withLock:fn=>fn(),read:async()=>state,write:async s=>{state=s;}};
 await syncLedgerSheet({...f,client,stateStore,expectedSheetIds:ids});
 for(const r of writes.filter(r=>r.updateCells?.start?.sheetId===12)){assert.ok([1,13].includes(r.updateCells.start.columnIndex));if(r.updateCells.start.columnIndex===1)assert.equal(r.updateCells.rows[0].values.length,8);}
 const sourceRows=writes.filter(r=>r.updateCells?.start?.sheetId===12&&r.updateCells.start.columnIndex===13);assert.equal(sourceRows[0].updateCells.rows[0].values[3].userEnteredValue.stringValue,values.find(row=>row[15]===snapshot.transactions[0].id)[15]);assert.equal((await f.db.query('SELECT count(*) FROM transaction_annotations')).rows[0].count,0);
 }finally{await f.db.close();}
});

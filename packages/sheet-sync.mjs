import{sheetLedgerSnapshot,transactionSheetRow,readSheetCommands,applySheetCommands,serialDate,pretty,pacificTimestamp}from'./sheet-ledger.mjs';
const headers=['Date','Merchant','Amount (USD)','Account','Purpose','Category','Note','Review','Edit purpose','Edit category','Edit note','Apply','Edit result','Last synced','Status','Record ID','Revision'];
const uv=value=>value==null?{}:{userEnteredValue:typeof value==='number'?{numberValue:value}:typeof value==='boolean'?{boolValue:value}:{stringValue:String(value)}};
const write=(sheetId,rowIndex,columnIndex,rows)=>({updateCells:{start:{sheetId,rowIndex,columnIndex},rows:rows.map(row=>({values:row.map(uv)})),fields:'userEnteredValue'}});
export async function syncLedgerSheet({db,ledger,owner,client,stateStore,expectedSheetIds}){
 return stateStore.withLock(async()=>{
  const metadata=await client.metadata(),sheets=metadata.sheets||[],lookup=Object.fromEntries(sheets.map(s=>[s.properties.title,s]));
  for(const name of ['Overview','Transactions','Accounts'])if(lookup[name]?.properties.sheetId!==expectedSheetIds[name])throw Error('sheets_identity_changed');
  const txSheet=lookup.Transactions,table=txSheet.tables?.find(t=>t.name==='LuciusTransactions');if(!table||table.range.startRowIndex!==5||table.range.startColumnIndex!==1||table.range.endColumnIndex!==18)throw Error('sheets_table_changed');
  let snapshot=await sheetLedgerSnapshot(db,owner);
  if(snapshot.transactions.length>20000||new Set(snapshot.transactions.map(t=>t.id)).size!==snapshot.transactions.length)throw Error('sheets_transaction_capacity');
  const grid=await client.readTransactions(txSheet.properties.gridProperties.rowCount);
  if(JSON.stringify(grid.headers)!==JSON.stringify(headers))throw Error('sheets_headers_changed');
  const rows=readSheetCommands(grid.rows);
  if(rows.some(r=>r.error?.startsWith('Duplicate')||!r.id||!snapshot.transactions.some(t=>t.id===r.id)))throw Error('sheets_row_identity_invalid');
  const applied=await applySheetCommands({db,ledger,owner,snapshot,rows,state:await stateStore.read()||{commands:{}},sheetIdentity:client.id});
  // Persist acknowledgement hashes before any Sheet writes. A process crash is
  // also safe because Ledger's unique provider key makes each intent idempotent.
  await stateStore.write(applied.state);
  const latestOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];snapshot=await sheetLedgerSnapshot(db,latestOwner);
  const byId=new Map(rows.map(r=>[r.id,r])),newRows=snapshot.transactions.filter(t=>!byId.has(t.id));
  const lastRow=Math.max(6,...rows.map(r=>r.row))+newRows.length,gridRows=txSheet.properties.gridProperties.rowCount;
  const requests=[];
  if(lastRow>gridRows)requests.push({appendDimension:{sheetId:txSheet.properties.sheetId,dimension:'ROWS',length:lastRow-gridRows+100}});
  for(const t of snapshot.transactions){
   const existing=byId.get(t.id);if(!existing)continue;const row=transactionSheetRow(t,snapshot.asOf);
   // Existing editable J:M cells are NEVER overwritten, even if someone edits
   // while this HTTP request is in flight. Only canonical/result fields change.
   requests.push(write(expectedSheetIds.Transactions,existing.row-1,1,[row.slice(0,8)]));
   requests.push(write(expectedSheetIds.Transactions,existing.row-1,13,[[applied.statuses.get(existing.row)||'Ready',...row.slice(13)]]));
  }
  if(newRows.length){const start=lastRow-newRows.length;
   requests.push({copyPaste:{source:{sheetId:expectedSheetIds.Transactions,startRowIndex:6,endRowIndex:7,startColumnIndex:1,endColumnIndex:18},destination:{sheetId:expectedSheetIds.Transactions,startRowIndex:start,endRowIndex:lastRow,startColumnIndex:1,endColumnIndex:18},pasteType:'PASTE_FORMAT'}});
   requests.push(write(expectedSheetIds.Transactions,start,1,newRows.map(t=>{const row=transactionSheetRow(t,snapshot.asOf);row[12]='Ready';return row;})));
  }
  requests.push({updateTable:{table:{tableId:table.tableId,range:{...table.range,endRowIndex:Math.max(7,lastRow)}},fields:'range'}});
  const O=expectedSheetIds.Overview,T=expectedSheetIds.Transactions,A=expectedSheetIds.Accounts;
  const sum=(purpose,status='Posted')=>`SUMIFS(Transactions!D7:D${lastRow},Transactions!F7:F${lastRow},"${purpose}",Transactions!P7:P${lastRow},"${status}",Transactions!B7:B${lastRow},">="&DATE(YEAR(C5),MONTH(C5),1),Transactions!B7:B${lastRow},"<"&EDATE(DATE(YEAR(C5),MONTH(C5),1),1))`;
  requests.push(write(O,4,2,[[serialDate(snapshot.date)]]),write(O,4,6,[['Syncing; edits checked once a minute']]),write(O,6,2,[[snapshot.facts.budgetCents/100]]),write(O,6,5,[['Last synced',pacificTimestamp(snapshot.asOf)]]),write(O,11,5,[['Blank edit cells keep current values. Type [clear] in Edit note to remove a note.']]));
  const formulas=[['C8','='+sum('Everyday spending')+'+'+sum('Refund')],['C11',`=COUNTIFS(Transactions!I7:I${lastRow},"Needs your input",Transactions!P7:P${lastRow},"Posted",Transactions!B7:B${lastRow},">="&DATE(YEAR(C5),MONTH(C5),1),Transactions!B7:B${lastRow},"<"&EDATE(DATE(YEAR(C5),MONTH(C5),1),1))`],['C12','='+sum('Everyday spending','Pending')]];
  for(const [cell,formula]of formulas)requests.push({updateCells:{start:{sheetId:O,rowIndex:Number(cell.slice(1))-1,columnIndex:2},rows:[{values:[{userEnteredValue:{formulaValue:formula}}]}],fields:'userEnteredValue'}});
  const oldAccountRows=Math.max(6,sheets.find(s=>s.properties.title==='Accounts').properties.gridProperties.rowCount);
  const accountRows=snapshot.accounts.map(a=>[a.name,a.institution,pretty(a.subtype||a.type),...['availableCents','currentCents','limitCents'].map(k=>a.balance?.[k]==null?null:a.balance[k]/100),...['minimumPaymentCents','statementBalanceCents'].map(k=>a.liability?.[k]==null?null:a.liability[k]/100),a.liability?.nextPaymentDueDate?serialDate(a.liability.nextPaymentDueDate):null,a.balance?.observedAt?pacificTimestamp(a.balance.observedAt):'',a.balance?.observedAt&&Date.now()-Date.parse(a.balance.observedAt)<12*3600000?'Cached bank data':'Older or missing bank snapshot']);
  if(accountRows.length+6>oldAccountRows)throw Error('sheets_account_capacity');
  requests.push({updateCells:{range:{sheetId:A,startRowIndex:6,endRowIndex:oldAccountRows,startColumnIndex:1,endColumnIndex:12},rows:accountRows.map(row=>({values:row.map(uv)})),fields:'userEnteredValue'}});
  // Batch bounded chunks; RAW CellData stringValue prevents formula injection.
  for(let i=0;i<requests.length;i+=300)await client.batch(requests.slice(i,i+300));
  await client.batch([write(O,4,6,[['Connected · checked '+pacificTimestamp(new Date())]])]);
  return{transactions:snapshot.transactions.length,accounts:snapshot.accounts.length,saved:[...applied.statuses.values()].filter(s=>s==='Saved').length};
 });
}

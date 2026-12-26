import{matchReimbursementRules}from'./reimbursement-rules.mjs';
import{createHash,randomUUID}from'node:crypto';
import{classifyTransaction,matchMerchantRefunds}from'./classification.mjs';
import{matchOwnedTransfers}from'./transfers.mjs';
import{snapshot,localDate}from'./finance.mjs';
import{budgetForDate}from'./budgets.mjs';
import{cardSafeText}from'./card-privacy.mjs';

export const purposeNames={spending:'Everyday spending',refund:'Refund',rent:'Rent',car_payment:'Car payment',credit_card_payment:'Card payment',pass_through:'Pass-through money',internal_transfer:'Transfer',savings_transfer:'Savings transfer',income:'Income'};
export const sheetChoices=['Keep current',...Object.values(purposeNames)];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sheetRevision=t=>digest([t.id,t.bankRevision,t.annotationVersion,t.purpose,t.category,t.note]);
export const serialDate=value=>(Date.parse(value+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
export const pretty=value=>String(value||'Uncategorized').replaceAll('_',' ').replace(/\b\w+/g,w=>w[0].toUpperCase()+w.slice(1).toLowerCase());
export const cleanMerchant=value=>cardSafeText(String(value||'Unknown merchant')).replace(/\s+(?:REF(?:ERENCE)?\s*#|transaction#).*$/i,'').replace(/\s+ON\s+\d{1,2}\/\d{1,2}.*/i,'').replace(/\b(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{12,}\b/g,'').replace(/\b\d{4,}\b/g,'').replace(/\s+/g,' ').trim();
const label=value=>cardSafeText(String(value||'Account')).replace(/\d{4,}/g,'').trim();
export const pacificTimestamp=value=>new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(value));

// Read-only financial projection: no credentials, message history, jobs or bank raw data.
export async function sheetLedgerSnapshot(db,owner,{now=new Date().toISOString(),date=localDate(now)}={}){
 const startVersion=Number((await db.query('SELECT version FROM owners WHERE id=$1',[owner.id])).rows[0]?.version);
 if(startVersion!==Number(owner.version))throw Error('stale_version');
 const accounts=(await db.query('SELECT id,item_id,label,coverage FROM accounts WHERE owner_id=$1',[owner.id])).rows;
 const bank=(await db.query('SELECT id,revision,data FROM transactions WHERE owner_id=$1',[owner.id])).rows;
 const annotations=(await db.query('SELECT DISTINCT ON(a.transaction_id) a.transaction_id,a.purpose,a.version,m.content FROM transaction_annotations a LEFT JOIN messages m ON m.owner_id=a.owner_id AND m.id=a.source_message WHERE a.owner_id=$1 ORDER BY a.transaction_id,a.version DESC',[owner.id])).rows;
 const rules=(await db.query('SELECT id,definition,effective_date,revoked_at FROM rules WHERE owner_id=$1 AND revoked_at IS NULL',[owner.id])).rows;
 const definitions=rules.map(x=>x.definition);
 const purposes=Object.fromEntries(annotations.map(a=>[a.transaction_id,a.purpose]));
 const categories=Object.fromEntries(definitions.filter(r=>r.action==='transaction_category_override').map(r=>[r.transactionId,r.category]));
 const notes=Object.fromEntries(definitions.filter(r=>r.action==='transaction_note_override').map(r=>[r.transactionId,r.note]));
 const raw=bank.map(t=>t.data),types=Object.fromEntries(accounts.map(a=>[a.id,a.coverage.type]));
 const matchedPurposes=matchOwnedTransfers(raw,accounts,{excludedIds:Object.keys(purposes)});
 const matchedRefunds=matchMerchantRefunds(raw,{refundPolicy:owner.settings.refundPolicy,confirmedPurposes:purposes,accountTypes:types});
 const matchedReimbursements=matchReimbursementRules(raw,rules);
 const classified=raw.map(t=>classifyTransaction(t,{confirmedPurposes:purposes,matchedPurposes,matchedRefunds,matchedReimbursements,accountTypes:types,categoryOverrides:categories}));
 const budget=await budgetForDate(db,owner,date),facts=snapshot({transactions:classified,budgetCents:budget.amountCents,date,coverage:[],watermark:now});
 const balances=(await db.query("SELECT DISTINCT ON(data->>'accountId') data FROM balance_snapshots WHERE owner_id=$1 ORDER BY data->>'accountId',(data->>'observedAt')::timestamptz DESC",[owner.id])).rows.map(x=>x.data);
 const liabilities=(await db.query('SELECT DISTINCT ON(account_id) data FROM liability_snapshots WHERE owner_id=$1 ORDER BY account_id,observed_at DESC',[owner.id])).rows.map(x=>x.data);
 const transactions=classified.map(t=>{const a=annotations.find(a=>a.transaction_id===t.id);return{id:t.id,date:t.date,merchant:cleanMerchant(t.merchant),account:label(accounts.find(a=>a.id===t.accountId)?.label),amountCents:t.amountCents,currency:t.currency,status:t.removed?'Removed':t.pending?'Pending':'Posted',purpose:t.kind,category:cardSafeText(t.category||'Uncategorized'),note:cardSafeText(Object.hasOwn(notes,t.id)?notes[t.id]:a?.content||'').slice(0,1500),classification:t.classification,bankRevision:Number(bank.find(b=>b.id===t.id).revision),annotationVersion:a?Number(a.version):null};}).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 if(Number((await db.query('SELECT version FROM owners WHERE id=$1',[owner.id])).rows[0]?.version)!==startVersion)throw Error('stale_version');
 return{asOf:now,date,ownerVersion:startVersion,facts,allocation:owner.settings.monthlyAllocationCents||{},transactions,accounts:accounts.map(a=>({id:a.id,name:label(a.label),institution:label(a.coverage.institution||''),type:a.coverage.type,subtype:a.coverage.subtype,balance:balances.find(b=>b.accountId===a.id)||null,liability:liabilities.find(l=>l.accountId===a.id)||null}))};
}

export function transactionSheetRow(t,asOf){return[serialDate(t.date),cleanMerchant(t.merchant),t.amountCents/100,label(t.account),purposeNames[t.purpose]||'Needs purpose',pretty(t.category),cardSafeText(t.note),t.classification?.needsReview?'Needs your input':t.classification?.source==='owner'?'Your explanation':t.classification?.estimated?'Estimated category':t.classification?.source?.includes('pair')?'Matched':'Automatic','Keep current','','',false,'',pacificTimestamp(asOf),t.status,t.id,sheetRevision(t)];}

function readCell(cell){const v=cell?.userEnteredValue||{};if('formulaValue'in v)throw Error('Formulas are not accepted in edit cells');return v.stringValue??v.boolValue??v.numberValue??'';}
export function readSheetCommands(rowData){
 const rows=[],counts=new Map();
 for(let i=0;i<rowData.length;i++){
  const cells=rowData[i]?.values||[];let id,revision,command,error;
  try{id=readCell(cells[15]);revision=readCell(cells[16]);command={purpose:readCell(cells[8]),category:readCell(cells[9]),note:readCell(cells[10]),apply:readCell(cells[11])};}catch(e){error=e.message;}
  if(!id&&!cells.some(c=>c?.userEnteredValue))continue;
  if(typeof id==='string'&&id)counts.set(id,(counts.get(id)||0)+1);
  rows.push({row:i+7,id,revision,command,error});
 }
 return rows.map(row=>({...row,...(counts.get(row.id)>1?{error:'Duplicate record ID; no edit applied'}:{})}));
}
function commandIntent(command,t){
 if(!sheetChoices.includes(command.purpose))throw Error('Choose a valid purpose');
 if(typeof command.category!=='string'||typeof command.note!=='string')throw Error('Category and note must be text');
 if(command.category.length>80||command.note.length>1500||/[\x00-\x1f]/.test(command.category+command.note))throw Error('Edit text is too long or contains control characters');
 const purpose=command.purpose==='Keep current'?t.purpose:Object.entries(purposeNames).find(([,v])=>v===command.purpose)?.[0];
 if(!Object.hasOwn(purposeNames,purpose))throw Error('Choose a purpose before saving this payment');
 if(t.status!=='Posted')throw Error('Only posted payments can be explained');
 if((purpose==='spending'&&t.amountCents<0)||(['refund','income'].includes(purpose)&&t.amountCents>=0))throw Error('Purpose does not match the payment direction');
 return{type:'annotate_transaction',transactionId:t.id,purpose,...(command.category.trim()?{category:command.category.trim()}:{}),note:command.note.trim()?(command.note.trim()==='[clear]'?'':command.note.trim()):t.note};
}

export async function applySheetCommands({db,ledger,owner,snapshot,rows,state={commands:{}},sheetIdentity}){
 const next=structuredClone(state);next.commands??={};const statuses=new Map(),owned=new Map(snapshot.transactions.map(t=>[t.id,t]));
 for(const row of rows){
  const t=owned.get(row.id);if(row.error||!t){statuses.set(row.row,row.error||'Unknown record; no edit applied');continue;}
  if(row.command.apply!==true){statuses.set(row.row,'Ready');continue;}
  const hash=digest([row.command.purpose,row.command.category,row.command.note]);
  const prior=next.commands[row.id];if(prior?.hash===hash){statuses.set(row.row,prior.result);continue;}
  let result;try{
   const intent=commandIntent(row.command,t);
   // Hash + starting revision gives crash-safe idempotence in the database even
   // if the encrypted local sync state was not written after the commit.
   const providerKey='sheet:'+digest([sheetIdentity,row.id,row.revision,hash]);
   const receipt=(await db.query('SELECT id FROM messages WHERE owner_id=$1 AND provider_key=$2',[owner.id,providerKey])).rows[0];
   if(!receipt&&row.revision!==sheetRevision(t))throw Error('Conflict: ledger changed. Review current values, then change your edit to retry');
   const latestOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
   await ledger.applyIntent({owner:owner.id,messageId:randomUUID(),providerKey,channel:'sheet',content:JSON.stringify({source:'sheet',purpose:intent.purpose,category:intent.category||null,note:intent.note??null}),expectedVersion:Number(latestOwner.version),intent,queueAcknowledgement:false,beforeApply:async(tx,currentOwner)=>{
    const current=await sheetLedgerSnapshot(tx,currentOwner,{date:snapshot.date});const currentTx=current.transactions.find(x=>x.id===row.id);
    if(!currentTx||sheetRevision(currentTx)!==row.revision)throw Error('Conflict: ledger changed. Review current values, then change your edit to retry');
   }});result='Saved';
  }catch(error){if(error.message==='stale_version'){statuses.set(row.row,'Retrying after another ledger update');continue;}if(!/^(?:Choose|Category|Edit text|Only posted|Purpose|Conflict)/.test(error.message))throw error;result=error.message;}
  next.commands[row.id]={hash,result};statuses.set(row.row,result);
 }
 return{state:next,statuses};
}

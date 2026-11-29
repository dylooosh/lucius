import { PGlite } from '@electric-sql/pglite';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Ledger } from '../packages/ledger.mjs';
import { snapshot, renderDaily } from '../packages/finance.mjs';
import { deliverOne } from '../packages/delivery.mjs';
const data=new URL('../data/synthetic-demo/',import.meta.url);
await mkdir(data,{recursive:true});
const db=new PGlite(data.pathname);
if (!(await db.query("SELECT to_regclass('public.owners') AS present")).rows[0].present) await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
await db.query("INSERT INTO owners(id) VALUES('synthetic-owner') ON CONFLICT DO NOTHING");
await db.query("INSERT INTO plaid_items(owner_id,id) VALUES('synthetic-owner','fixture') ON CONFLICT DO NOTHING");
const ledger=new Ledger(db);
const rows=await ledger.sync('synthetic-owner','fixture',{
  sync:async()=>({added:[{id:'fixture-purchase',currency:'USD',amountCents:7200,date:'2026-11-27',pending:false,kind:'spending',category:'Groceries'}],modified:[],removed:[],nextCursor:'fixture-cursor',hasMore:false,historicalReady:true}),
  lastProviderUpdate:async()=> '2026-11-28T02:00:00Z',
},'2026-11-28T03:00:00Z');
await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES('synthetic-owner','fixture-question','open','What was the purchase for?') ON CONFLICT DO NOTHING");
const settings={transactions:rows,budgetCents:200000,date:'2026-11-27',coverage:[{initialized:true,ingestedAt:'2026-11-28T03:00Z',providerUpdatedAt:'2026-11-28T02:00Z',stale:false}],watermark:'2026-11-27T00:00Z'};
const before=(await db.query("SELECT id,text FROM questions WHERE state='open'")).rows;
console.log('SYNTHETIC ONLY — no bank, AI, messaging or calling provider used.');
console.log(renderDaily(snapshot(settings),before).join('\n\n'));
const version=Number((await db.query("SELECT version FROM owners WHERE id='synthetic-owner'")).rows[0].version);
await ledger.applyIntent({owner:'synthetic-owner',messageId:randomUUID(),providerKey:'fixture-reply',channel:'voice',content:'Weekly groceries',expectedVersion:version,intent:{type:'answer_question',questionId:'fixture-question',answer:'Weekly groceries'}});
const after=(await db.query("SELECT id,text FROM questions WHERE state='open'")).rows;
await deliverOne(db,{send:async envelope=>({id:`mock:${envelope.key}`})},{enabled:true});
console.log('\nAfter the voice answer, the next text check-in says:');
console.log(renderDaily(snapshot(settings),after).join('\n\n'));
await db.close();

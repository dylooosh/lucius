import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {persistReport,scheduleReports} from '../packages/reports.mjs';import {Ledger} from '../packages/ledger.mjs';
test('A material closed-month correction is versioned once and waits for the prior delivery',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
 const p={owner:'owner',key:'month-end:2026-11',facts:{window:{start:'2026-11-01'},spentCents:100000,budgetCents:200000,complete:false},bubbles:['Synthetic review'],now:'2026-12-01T17:00:00Z',aiAvailable:true,materialCorrectionCents:1000};
 assert.equal((await persistReport(db,p)).version,1);
 const corrected={...p,facts:{...p.facts,spentCents:102000}};
 assert.equal((await persistReport(db,corrected)).held,'previous_delivery_unconfirmed');
 await db.query("UPDATE outbox SET state='sent' WHERE key=$1",[p.key]);
 assert.equal((await persistReport(db,corrected)).version,2);
 assert.equal((await persistReport(db,corrected)).duplicate,true);
 const small={...corrected,facts:{...corrected.facts,spentCents:102001}};
 assert.equal((await persistReport(db,small)).duplicate,true);
 const rows=(await db.query('SELECT key,payload FROM outbox ORDER BY key')).rows;
 assert.equal(rows.length,2);assert.match(rows[1].key,/:correction:2$/);assert.match(rows[1].payload.bubbles[0],/^Correction/);
 assert.equal((await db.query('SELECT count(*) FROM finance_snapshots')).rows[0].count,2);
 const ledger=new Ledger(db);await scheduleReports(ledger,'owner','2026-12-02T17:00:00Z',{enabled:true});
 assert.equal((await db.query("SELECT count(*) FROM jobs WHERE key='month-end:2026-11'")).rows[0].count,1);
 }finally{await db.close();}
});
test('Correction planning is disabled by default and creates at most one job per closed month per local day',async()=>{
 const {scheduleCorrections}=await import('../packages/reports.mjs');const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
 const old={window:{start:'2026-11-01'},spentCents:10000,budgetCents:200000,complete:true};
 await persistReport(db,{owner:'owner',key:'month-end:2026-11',facts:old,bubbles:['Synthetic'],now:'2026-12-01T17:00Z',aiAvailable:true});
 let reads=0;const options={db,ledger:new Ledger(db),owner:'owner',now:'2026-12-02T17:00Z',thresholdCents:1000,factsForDate:async date=>{reads++;assert.equal(date,'2026-11-30');return{...old,spentCents:12000};}};
 assert.deepEqual(await scheduleCorrections(options),[]);assert.equal(reads,0);
 await scheduleCorrections({...options,enabled:true});await scheduleCorrections({...options,enabled:true});
 await db.exec("UPDATE jobs SET state='held' WHERE kind='month-end-correction'");
 await scheduleCorrections({...options,enabled:true,now:'2026-12-03T17:00Z'});
 assert.equal((await db.query("SELECT count(*) FROM jobs WHERE kind='month-end-correction'")).rows[0].count,1);
 }finally{await db.close();}
});

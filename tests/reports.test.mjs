import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { Ledger } from '../packages/ledger.mjs';
import { scheduleReports, monthEndFacts, persistReport,regularReportDay } from '../packages/reports.mjs';
test('Every-other-day reporting follows anchored local dates across months and DST; month-end is independent',async()=>{
 const regularSchedule={everyDays:2,anchorDate:'2026-11-30'};
 assert.equal(regularReportDay('2026-12-01',regularSchedule),false);assert.equal(regularReportDay('2026-12-02',regularSchedule),true);assert.equal(regularReportDay('2027-01-01',regularSchedule),true);
 assert.equal(regularReportDay('2026-11-29',regularSchedule),false);
 assert.equal(regularReportDay('2027-03-15',{everyDays:2,anchorDate:'2027-03-13'}),true);
 const queued=[],ledger={enqueue:async(...args)=>queued.push(args)};
 assert.deepEqual(await scheduleReports(ledger,'o','2026-12-02T03:00:00Z',{enabled:true,regularSchedule}),['month-end:2026-11']);
 assert.deepEqual(await scheduleReports(ledger,'o','2026-12-03T03:00:00Z',{enabled:true,regularSchedule}),['daily:2026-12-02','month-end:2026-11']);
 assert.throws(()=>regularReportDay('2026-12-02',{everyDays:0,anchorDate:'2026-11-30'}),/invalid_report_cadence/);
});
test('one daily key, correct closed month, missed-day and AI-outage holds',async()=>{
  const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id) VALUES('o')");const ledger=new Ledger(db);
  await scheduleReports(ledger,'o','2026-11-28T02:59:00Z',{enabled:true});
  assert.equal((await db.query('SELECT * FROM jobs')).rows.length,0);
  await scheduleReports(ledger,'o','2026-11-28T03:00:00Z',{enabled:true});
  await scheduleReports(ledger,'o','2026-11-28T03:01:00Z',{enabled:true});
  assert.equal((await db.query('SELECT * FROM jobs')).rows.length,1);
  const keys=await scheduleReports(ledger,'o','2026-12-01T17:00:00Z',{enabled:true});assert.deepEqual(keys,['month-end:2026-11']);
  const f=monthEndFacts({date:'2026-12-01',budgetCents:100000,watermark:'2026-11-01T00:00Z',coverage:[],transactions:[{id:'nov',date:'2026-11-30',amountCents:5000,kind:'spending',category:'Groceries'},{id:'dec',date:'2026-12-01',amountCents:7000,kind:'spending'}]});
  assert.equal(f.spentCents,5000);assert.equal(f.provisional,true);assert.deepEqual(f.transactionIds,['nov']);
  const params={owner:'o',key:'daily:2026-11-27',facts:f,bubbles:['Synthetic'],now:'2026-11-28T03:00Z',jobDate:'2026-11-27',currentDate:'2026-11-27',aiAvailable:true};
  assert.deepEqual(await persistReport(db,{...params,aiAvailable:false}),{held:'ai_unavailable'});
  assert.deepEqual(await persistReport(db,{...params,currentDate:'2026-11-28'}),{held:'expired_daily'});
  assert.equal((await persistReport(db,params)).saved,true);
  assert.deepEqual(await persistReport(db,params),{duplicate:true});
  assert.equal((await db.query('SELECT * FROM outbox')).rows.length,1);await db.close();
});
test('A budget or bank version change while a report is being written prevents stale delivery',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,version) VALUES('owner',1)");
 await assert.rejects(persistReport(db,{owner:'owner',key:'daily:2026-11-29',facts:{},bubbles:['Synthetic stale report'],now:'2026-11-29T20:00Z',currentDate:'2026-11-29',jobDate:'2026-11-29',aiAvailable:true,expectedVersion:0}),/stale_version/);
 assert.equal((await db.query('SELECT count(*) FROM finance_snapshots')).rows[0].count,0);
 assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,0);
 }finally{await db.close();}
});

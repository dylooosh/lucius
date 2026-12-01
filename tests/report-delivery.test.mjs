import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';import{guardReportVersion}from'../packages/report-delivery.mjs';
test('A ledger change withdraws obsolete report text and queues exactly one grounded regeneration, including a partial-send change',async()=>{
 const db=new PGlite();try{await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id,version) VALUES('owner',2)");
 const row={owner_id:'owner',id:'draft',key:'daily:2026-11-30',payload:{ledgerVersion:1,reportContext:{date:'2026-11-30',phase:'daily',ownerRequested:false},bubbleDelivery:{parts:[{state:'sent',providerId:'sent-part'},{state:'queued'}]}}};
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner','draft',$1,'text',$2,'sending')",[row.key,row.payload]);
 assert.equal((await guardReportVersion(db,row)).cancel,true);await guardReportVersion(db,row);const jobs=(await db.query('SELECT * FROM jobs')).rows;assert.equal(jobs.length,1);assert.equal(jobs[0].payload.partial,true);assert.equal(jobs[0].kind,'requested_update');
 assert.equal((await guardReportVersion(db,{...row,payload:{...row.payload,ledgerVersion:2}})).allowed,true);
 await db.query("UPDATE outbox SET state='uncertain' WHERE id='draft'");assert.equal((await guardReportVersion(db,row)).reason,'report_delivery_uncertain');assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,1);
 }finally{await db.close();}
});

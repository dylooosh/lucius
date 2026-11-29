import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {prepareDeliveryProbe,deliveryProbeText} from '../packages/delivery-probe.mjs';
test('An approved setup probe waits for 24 hours of inactivity, sends once and expires without sending',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO messages VALUES('owner','message','fixture','text','inbound','Synthetic hello','2026-11-28T12:00:00Z');INSERT INTO jobs(owner_id,id,key,kind,payload,due_at,state,lease_token,attempts) VALUES('owner','job','probe','delivery_probe','{}',now(),'running','lease',1)");
 const job={id:'job',lease_token:'lease',payload:{ownerApproved:true,expiresAt:'2026-12-01T12:00:00Z'}};
 await assert.rejects(prepareDeliveryProbe(db,{owner:'owner',job:{...job,payload:{}},now:'2026-11-29T00:00:00Z'}),/not_approved/);
 assert.equal((await prepareDeliveryProbe(db,{owner:'owner',job,now:'2026-11-29T00:00:00Z'})).rescheduled,true);
 assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,0);
 await db.query("UPDATE jobs SET state='running',lease_token='lease' WHERE id='job'");
 assert.equal((await prepareDeliveryProbe(db,{owner:'owner',job,now:'2026-11-29T12:01:00Z'})).queued,true);
 await prepareDeliveryProbe(db,{owner:'owner',job,now:'2026-11-29T12:02:00Z'});
 const rows=(await db.query('SELECT payload FROM outbox')).rows;assert.equal(rows.length,1);assert.deepEqual(rows[0].payload.bubbles,[deliveryProbeText]);
 assert.equal((await prepareDeliveryProbe(db,{owner:'owner',job,now:'2026-12-02T00:00:00Z'})).expired,true);
 }finally{await db.close();}
});

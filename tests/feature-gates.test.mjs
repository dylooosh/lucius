import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {Ledger} from '../packages/ledger.mjs';import {deliverOne} from '../packages/delivery.mjs';
test('Disabled scheduled reports remain queued while an authorized inbound reply can run and send',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
 const ledger=new Ledger(db),now='2026-11-29T20:00Z';
 await ledger.enqueue('owner','daily:2026-11-29','daily',{},now);await ledger.enqueue('owner','inbound:fixture','inbound_text',{},now);
 assert.equal((await ledger.lease(now,'2026-11-29T20:05Z',{kinds:['inbound_text']})).kind,'inbound_text');
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner','a','daily:2026-11-29','text',$1),('owner','b','reply:fixture','text',$2)",[{bubbles:['Scheduled fixture']},{bubbles:['Authorized reply']}]);
 const sent=[];const transport={send:async message=>{sent.push(message.key);return{id:'synthetic-provider-id'};}};
 await deliverOne(db,transport,{enabled:true,keyPatterns:['reply:%','ack:%']});
 assert.deepEqual(sent,['reply:fixture']);assert.equal((await db.query("SELECT state FROM outbox WHERE key='daily:2026-11-29'")).rows[0].state,'queued');
 }finally{await db.close();}
});

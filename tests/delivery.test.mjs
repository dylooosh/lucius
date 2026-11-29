import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { deliverOne, recoverInterruptedSends } from '../packages/delivery.mjs';
test('uncertain send and interrupted process are held instead of duplicated',async()=>{
  const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id) VALUES('o')");
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('o','1','key','text','{}')");
  let sends=0;const transport={send:async()=>{sends++;throw new Error('timeout');}};
  assert.deepEqual(await deliverOne(db,transport),{disabled:true});assert.equal(sends,0);
  assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{uncertain:true});
  assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{empty:true});assert.equal(sends,1);
  await db.query("UPDATE outbox SET state='sending'");await recoverInterruptedSends(db);
  assert.equal((await db.query('SELECT state FROM outbox')).rows[0].state,'uncertain');await db.close();
});
test('a sent reply becomes durable conversation history once',async()=>{
 const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('o')");
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('o','1','reply','text',$1)",[{bubbles:['Saved your answer.']}]);
 const transport={send:async()=>({id:'provider-message'})};assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{sent:true});assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{empty:true});
 const history=(await db.query('SELECT direction,content FROM messages')).rows;assert.deepEqual(history,[{direction:'outbound',content:'Saved your answer.'}]);await db.close();
});

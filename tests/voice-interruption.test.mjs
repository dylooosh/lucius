import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {deliverOne} from '../packages/delivery.mjs';
test('Interrupted speech is marked in model history while text receipts cannot replace message contents',async()=>{
 const db=new PGlite();try{
  await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
  for(const channel of ['voice','text']){
   await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner',$1,$1,$2,$3)",[channel,channel,{bubbles:['Synthetic answer']}]);
   await deliverOne(db,{send:async()=>({id:'fixture',deliveredContent:'[Interrupted] Intended synthetic answer'})},{enabled:true,channels:[channel],key:channel});
  }
  const rows=(await db.query('SELECT channel,content FROM messages')).rows;
  assert.equal(rows.find(x=>x.channel==='voice').content,'[Interrupted] Intended synthetic answer');assert.equal(rows.find(x=>x.channel==='text').content,'Synthetic answer');
 }finally{await db.close();}
});

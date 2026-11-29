import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';import{deliverOne,recoverInterruptedSends}from'../packages/delivery.mjs';
test('The text worker never sends or recovers a voice worker delivery',async()=>{
 const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('o')");
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('o','1','call','voice',$1,'sending'),('o','2','call2','voice',$1,'queued'),('o','3','text','text',$1,'queued')",[{bubbles:['Synthetic reply']}]);
 await recoverInterruptedSends(db);assert.equal((await db.query("SELECT state FROM outbox WHERE id='1'")).rows[0].state,'sending');
 const sent=[];const transport={send:async x=>{sent.push(x.channel);return{id:'fake-'+x.key};}};
 await deliverOne(db,transport,{enabled:true});assert.deepEqual(sent,['text']);assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{empty:true});
 await deliverOne(db,transport,{enabled:true,channels:['voice'],key:'call2'});assert.deepEqual(sent,['text','voice']);await db.close();
});

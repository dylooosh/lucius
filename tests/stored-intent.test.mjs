import test from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';import{PGlite}from'@electric-sql/pglite';import{Ledger}from'../packages/ledger.mjs';
test('Previously ingested replies resolve questions once and cancel pending calls',async()=>{
 const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id) VALUES('owner'),('other')");
 await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','m','linq:one','text','inbound','That was rent')");
 await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES('owner','q','open','Purpose?')");const ledger=new Ledger(db);
 await ledger.enqueue('owner','call:q','call',{},new Date().toISOString(),'q');
 const command={owner:'owner',messageId:'m',expectedVersion:0,intent:{type:'answer_question',questionId:'q',answer:'Rent'},ackPayload:{bubbles:['Saved your answer.']}};
 assert.equal((await ledger.applyStoredIntent(command)).saved,true);assert.equal((await ledger.applyStoredIntent(command)).duplicate,true);
 assert.equal((await db.query('SELECT state FROM jobs')).rows[0].state,'cancelled');assert.deepEqual((await db.query('SELECT payload FROM outbox')).rows[0].payload,command.ackPayload);
 await assert.rejects(ledger.applyStoredIntent({...command,owner:'other'}),/unknown_inbound_message/);
 assert.equal((await db.query('SELECT answer FROM questions')).rows[0].answer,'Rent');await db.close();
});

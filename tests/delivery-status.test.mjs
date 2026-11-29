import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {ownerDeliveryEvent,historyDeliveryEvent,recordDelivery} from '../packages/delivery-status.mjs';
test('Out-of-order delivery receipts never regress read status or resolve an unanswered question',async()=>{
 const db=new PGlite();try{
 for(const f of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO questions(owner_id,id,state,text) VALUES('owner','question','open','Synthetic question')");
 const event={key:'read',providerId:'synthetic',stage:'read',at:'2026-11-29T08:00:00Z'};
 assert.equal((await recordDelivery(db,'owner',event)).stage,'read');
 assert.equal((await recordDelivery(db,'owner',{...event,key:'delivered',stage:'delivered',at:'2026-11-29T07:59:00Z'})).stage,'read');
 assert.equal((await recordDelivery(db,'owner',{...event,key:'failed',stage:'failed'})).stage,'read');
 assert.equal((await recordDelivery(db,'owner',event)).duplicate,true);
 assert.equal((await db.query('SELECT state FROM questions')).rows[0].state,'open');
 assert.ok((await db.query('SELECT failed_at FROM message_delivery')).rows[0].failed_at);
 const raw={event_id:'fixture',event_type:'message.read',created_at:event.at,data:{id:'synthetic',chat:{id:'owner-chat'},direction:'outbound',read_at:event.at}};
 assert.equal(ownerDeliveryEvent(raw,{chatId:'owner-chat'}).stage,'read');assert.equal(ownerDeliveryEvent(raw,{chatId:'other-chat'}),null);
 assert.equal(ownerDeliveryEvent({...raw,data:{...raw.data,direction:'inbound'}},{chatId:'owner-chat'}),null);
 assert.equal(historyDeliveryEvent({id:'synthetic',chat_id:'owner-chat',is_from_me:true,read_at:event.at},{chatId:'owner-chat'}).stage,'read');
 }finally{await db.close();}
});

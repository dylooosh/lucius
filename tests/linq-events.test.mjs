import test from'node:test';import assert from'node:assert/strict';import{ownerTextEvent}from'../packages/linq-events.mjs';
test('Inbound bridge admits only owner text from the fixed private chat',()=>{
 const cfg={chatId:'chat',phone:'+12025550123'};
 const event={event_type:'message.received',event_id:'event',created_at:'2026-11-28T20:00:00Z',data:{id:'msg',chat:{id:'chat'},direction:'inbound',sender_handle:{handle:cfg.phone,is_me:false},parts:[{type:'text',value:'My answer'}]}};
 assert.equal(ownerTextEvent(event,cfg).key,'linq:msg');
 assert.equal(ownerTextEvent({...event,data:{...event.data,sender_handle:{handle:'+12025550199',is_me:false}}},cfg),null);
 assert.equal(ownerTextEvent({...event,event_type:'message.sent'},cfg),null);
 assert.equal(ownerTextEvent({...event,data:{...event.data,chat:{id:'other'}}},cfg),null);
 assert.equal(ownerTextEvent({...event,data:{...event.data,direction:'outbound'}},cfg),null);
});
test('legacy nested and current flat payloads share a stable deduplication key',()=>{
 const cfg={chatId:'chat',phone:'+12025550123'},sender={handle:cfg.phone,is_me:false},at='2026-11-28T20:00:00Z',parts=[{type:'text',value:'Answer'}];
 const flat={event_type:'message.received',event_id:'event-one',created_at:at,webhook_version:'2026-02-03',data:{chat:{id:'chat'},id:'message',sender_handle:sender,direction:'inbound',sent_at:at,parts}};
 const legacy={event_type:'message.received',event_id:'event-two',created_at:at,webhook_version:'2025-01-01',data:{chat_id:'chat',from_handle:sender,is_from_me:false,message:{id:'message',sent_at:at,parts}}};
 assert.deepEqual(ownerTextEvent(flat,cfg),ownerTextEvent(legacy,cfg));
 assert.equal(ownerTextEvent({...legacy,data:{...legacy.data,from_handle:{...sender,handle:'+12025550199'}}},cfg),null);
});

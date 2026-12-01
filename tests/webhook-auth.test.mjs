import test from'node:test';import assert from'node:assert/strict';import{createHmac}from'node:crypto';import http from'node:http';import{once}from'node:events';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{verifyForwardedWebhook,signingKey,relayStartupState}from'../packages/webhook-auth.mjs';import{createMessageReceiver}from'../packages/message-ingress.mjs';
const state={subscriptionId:'fixture-subscription',secret:'whsec_'+Buffer.alloc(32,7).toString('base64')},now=Date.now();
function headers(body,{timestamp=String(Math.floor(now/1000)),id='msg_fixture',secret=state.secret}={}){return{'content-type':'application/json','webhook-id':id,'webhook-timestamp':timestamp,'webhook-signature':'v1,'+createHmac('sha256',signingKey(secret)).update(id+'.'+timestamp+'.').update(body).digest('base64'),'x-webhook-subscription-id':state.subscriptionId};}
test('Forward authentication binds raw UTF-8 bytes, timestamp and subscription and fails closed on malformed or absent signing state',()=>{
 const body=Buffer.from('{"text":"Café 日本 €"}'),h=headers(body),verify=(patch={})=>verifyForwardedWebhook({body,headers:h,state,now,...patch});
 assert.equal(verify(),true);assert.equal(verify({body:Buffer.from('{"text":"changed"}')}),false);assert.equal(verify({headers:{}}),false);assert.equal(verify({state:{closedAt:new Date().toISOString()}}),false);
 assert.equal(verify({headers:headers(body,{timestamp:String(Math.floor(now/1000)-301)})}),false);assert.equal(verify({headers:headers(body,{timestamp:String(Math.floor(now/1000)+301)})}),false);
 for(const patch of [{'webhook-signature':'v1,AAAA'},{'webhook-signature':'v1,***'},{'webhook-timestamp':['123']},{'webhook-id':''},{'x-webhook-subscription-id':'different-subscription'}])assert.equal(verify({headers:{...h,...patch}}),false);
 const rotated={...h,'webhook-signature':'v1,AAAA '+h['webhook-signature']};assert.equal(verify({headers:rotated}),true);
});
test('Official CLI startup signing material is parsed privately, with ANSI color and legacy key encodings supported',()=>{
 const first=relayStartupState('\u001b[2mWebhook created: fixture-subscription\u001b[0m');
 assert.deepEqual(relayStartupState('unrelated status line',first),first);
 const next=relayStartupState('Signing secret: '+state.secret+' (this session only)',first);assert.deepEqual(next,state);
 assert.equal(signingKey(state.secret).length,32);assert.equal(signingKey(Buffer.alloc(32,7).toString('base64url')).length,32);assert.throws(()=>signingKey('short'),/invalid_webhook_secret/);
});
test('The real HTTP receiver rejects forged/replayed-timestamp requests and preserves signed Unicode messages idempotently',async()=>{
 const db=new PGlite();let server;
 try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id) VALUES('owner')");
  const config={chatId:'fixture-chat',phone:'+15555550123',ownerRequestedCalls:false};server=createMessageReceiver({db,config,signingState:async()=>state});server.listen(0,'127.0.0.1');await once(server,'listening');const url='http://127.0.0.1:'+server.address().port+'/linq';
  const event={event_type:'message.received',event_id:'fixture-event',data:{id:'fixture-message',chat_id:config.chatId,sender_handle:{handle:config.phone,is_me:false},parts:[{type:'text',value:'Café 日本 €'}],sent_at:new Date().toISOString()}};
  const body=Buffer.from(JSON.stringify(event)),h=headers(body);
  assert.equal((await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body})).status,401);
  assert.equal((await fetch(url,{method:'POST',headers:headers(body,{timestamp:String(Math.floor(now/1000)-301)}),body})).status,401);
  assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,0);
  const split=body.indexOf(Buffer.from('日'))+1;
  const status=await new Promise((resolve,reject)=>{const request=http.request(url,{method:'POST',headers:h},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.write(body.subarray(0,split));request.end(body.subarray(split));});assert.equal(status,204);
  assert.equal((await fetch(url,{method:'POST',headers:h,body})).status,204);assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,1);assert.equal((await db.query('SELECT content FROM messages')).rows[0].content,'Café 日本 €');assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,1);
  const outsider=Buffer.from(JSON.stringify({...event,event_id:'outsider',data:{...event.data,id:'outsider',chat_id:'foreign-chat'}}));assert.equal((await fetch(url,{method:'POST',headers:headers(outsider),body:outsider})).status,204);assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,1);
  assert.equal((await fetch(url,{method:'POST',headers:{'content-type':'text/plain'},body})).status,415);
  const bad=Buffer.from('{');assert.equal((await fetch(url,{method:'POST',headers:headers(bad),body:bad})).status,400);
 }finally{server?.closeAllConnections();if(server)await new Promise(resolve=>server.close(resolve));await db.close();}
});

test('An authenticated request uses current call capabilities after a maintenance change, and configuration failures fail closed',async()=>{
 const db=new PGlite();let server;
 try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id) VALUES('owner')");
  let enabled=false,unavailable=false,loads=0;
  const config=async()=>{loads++;if(unavailable)throw Error('configuration_unavailable');return {chatId:'fixture-chat',phone:'+15555550123',ownerRequestedCalls:enabled};};
  server=createMessageReceiver({db,config,signingState:async()=>state});server.listen(0,'127.0.0.1');await once(server,'listening');const url='http://127.0.0.1:'+server.address().port+'/linq';
  const send=async id=>{const body=Buffer.from(JSON.stringify({event_type:'message.received',event_id:'event-'+id,data:{id,chat_id:'fixture-chat',sender_handle:{handle:'+15555550123',is_me:false},parts:[{type:'text',value:'Call me'}],sent_at:new Date().toISOString()}}));return (await fetch(url,{method:'POST',headers:headers(body),body})).status;};
  assert.equal((await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);assert.equal(loads,0);
  assert.equal(await send('held-fixture'),204);enabled=true;assert.equal(await send('enabled-fixture'),204);enabled=false;assert.equal(await send('held-again-fixture'),204);
  const jobs=(await db.query("SELECT kind,payload->>'messageId' AS message_id FROM jobs ORDER BY kind")).rows;assert.equal(jobs.filter(j=>j.kind==='requested_call').length,1);assert.equal(jobs.filter(j=>j.kind==='inbound_text').length,2);
  unavailable=true;assert.equal(await send('unavailable-fixture'),503);assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,3);
 }finally{server?.closeAllConnections();if(server)await new Promise(resolve=>server.close(resolve));await db.close();}
});

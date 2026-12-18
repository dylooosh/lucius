import http from'node:http';import{randomUUID}from'node:crypto';
import{ownerTextEvent}from'./linq-events.mjs';import{ownerDeliveryEvent,recordDelivery}from'./delivery-status.mjs';import{queueInboundJob}from'./requested-calls.mjs';import{verifyForwardedWebhook}from'./webhook-auth.mjs';
export async function ingestLinqEvent(db,event,config){
 const receipt=ownerDeliveryEvent(event,config),message=receipt?null:ownerTextEvent(event,config);if(!receipt&&!message)return {ignored:true};
 if(receipt){const owners=(await db.query('SELECT id FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');return recordDelivery(db,owners[0].id,receipt);}
 return db.transaction(async tx=>{
  const owners=(await tx.query('SELECT id FROM owners FOR UPDATE')).rows;if(owners.length!==1)throw Error('owner_configuration');const owner=owners[0].id;
  const saved=await tx.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content,created_at) VALUES($1,$2,$3,'text','inbound',$4,$5) ON CONFLICT(owner_id,provider_key) DO NOTHING RETURNING id",[owner,randomUUID(),message.key,message.text,message.createdAt]);
  const routed=saved.rows.length&&config.codexBridgeEnabled===true&&(await tx.query('SELECT codex_bridge.receive_message($1) AS handled',[saved.rows[0].id])).rows[0]?.handled===true;
  if(saved.rows.length&&!routed)await queueInboundJob(tx,{owner,messageId:saved.rows[0].id,providerKey:message.key,chatId:config.chatId,text:message.text,ownerRequestedCalls:config.ownerRequestedCalls});
  return {saved:saved.rows.length===1};
 });
}
export function createMessageReceiver({db,config,signingState,onSaved}){
 const server=http.createServer({requestTimeout:15000,headersTimeout:10000,keepAliveTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='POST'||req.url!=='/linq'){res.writeHead(404);res.end();return;}
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')){res.writeHead(415);res.end();return;}
  try{
   const chunks=[];let bytes=0;
   for await(const chunk of req){bytes+=chunk.length;if(bytes>65536){res.setHeader('Connection','close');res.once('finish',()=>req.socket.destroy());res.writeHead(413);res.end();return;}chunks.push(chunk);}
   const body=Buffer.concat(chunks),state=await signingState();
   if(!verifyForwardedWebhook({body,headers:req.headers,state})){res.writeHead(401);res.end();return;}
   let event;try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));}catch{res.writeHead(400);res.end();return;}
   const currentConfig=typeof config==='function'?await config():config;
   const result=await ingestLinqEvent(db,event,currentConfig);if(result.saved)onSaved?.();res.writeHead(204);res.end();
  }catch{if(!res.headersSent){res.writeHead(503);res.end();}else res.destroy();}
 });
 server.maxConnections=32;server.maxRequestsPerSocket=100;
 server.on('clientError',(_error,socket)=>{if(socket.writable&&!socket.writableEnded)socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');else socket.destroy();});
 return server;
}

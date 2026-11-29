import{queueInboundJob}from'../packages/requested-calls.mjs';
import{ownerDeliveryEvent,recordDelivery}from'../packages/delivery-status.mjs';
import{PgDatabase}from'../packages/ledger.mjs';
import{runtimeConfig}from'../packages/runtime-config.mjs';
const config=await runtimeConfig();
import http from'node:http';import{randomUUID}from'node:crypto';import pg from'pg';import{ownerTextEvent}from'../packages/linq-events.mjs';
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2});
const cfg=config;
http.createServer(async(req,res)=>{
 if(req.method!=='POST'||req.url!=='/linq'){res.writeHead(404);res.end();return;}
 try{let body='';for await(const b of req){body+=b;if(body.length>65536){res.writeHead(413);res.end();return;}}
 const event=JSON.parse(body);const receipt=ownerDeliveryEvent(event,cfg);if(receipt){const owners=(await pool.query('SELECT id FROM owners FOR UPDATE')).rows;if(owners.length!==1)throw Error('owner_configuration');await recordDelivery(new PgDatabase(pool),owners[0].id,receipt);res.writeHead(204);res.end();return;}const message=ownerTextEvent(event,cfg);if(!message){res.writeHead(204);res.end();return;}
 const c=await pool.connect();try{await c.query('BEGIN');const owners=(await c.query('SELECT id FROM owners FOR UPDATE')).rows;if(owners.length!==1)throw Error('owner_configuration');const owner=owners[0].id;
 const saved=await c.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content,created_at) VALUES($1,$2,$3,'text','inbound',$4,$5) ON CONFLICT(owner_id,provider_key) DO NOTHING RETURNING id",[owner,randomUUID(),message.key,message.text,message.createdAt]);
 if(saved.rows.length)await queueInboundJob(c,{owner,messageId:saved.rows[0].id,providerKey:message.key,chatId:cfg.chatId,text:message.text,ownerRequestedCalls:cfg.ownerRequestedCalls});
 await c.query('COMMIT');res.writeHead(204);res.end();
 }catch{await c.query('ROLLBACK');throw Error('ingestion_failed');}finally{c.release();}
 }catch{res.writeHead(503);res.end();}
}).listen(4320,'127.0.0.1');

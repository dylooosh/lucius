import{queueInboundJob}from'../packages/requested-calls.mjs';
import{historyDeliveryEvent,recordDelivery}from'../packages/delivery-status.mjs';
import{PgDatabase}from'../packages/ledger.mjs';
import{runtimeConfig}from'../packages/runtime-config.mjs';
const config=await runtimeConfig();
import{execFile}from'node:child_process';import{promisify}from'node:util';import{randomUUID}from'node:crypto';import pg from'pg';
const run=promisify(execFile),pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:1});
const chat=config.chatId,phone=config.phone;
try{
 const owner=(await pool.query('SELECT id FROM owners')).rows;if(owner.length!==1)throw Error('owner_not_configured');
 let cursor,count=0;const pages=new Set();
 for(let n=0;n<100;n++){
 const args=['messages','list',chat,'--json','--limit','100',...(cursor?['--cursor',cursor]:[])];
 const {stdout}=await run('/usr/local/bin/linq',args,{maxBuffer:4*1024*1024,timeout:60000});const data=JSON.parse(stdout);
 for(const m of data.messages||[]){
 const receipt=historyDeliveryEvent(m,{chatId:chat});if(receipt)await recordDelivery(new PgDatabase(pool),owner[0].id,receipt);
 if(m.is_from_me||m.from_handle?.is_me||m.from_handle?.handle!==phone||m.chat_id!==chat)continue;
 const text=(m.parts||[]).filter(p=>p.type==='text').map(p=>p.value).join('\n');if(!text)continue;
 const client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner[0].id]);
 const msg=await client.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content,created_at) VALUES($1,$2,$3,'text','inbound',$4,$5) ON CONFLICT(owner_id,provider_key) DO NOTHING RETURNING id",[owner[0].id,randomUUID(),'linq:'+m.id,text,m.created_at]);
 if(msg.rows.length){await queueInboundJob(client,{owner:owner[0].id,messageId:msg.rows[0].id,providerKey:'linq:'+m.id,chatId:chat,text,ownerRequestedCalls:config.ownerRequestedCalls});count++;}
 await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }
 cursor=data.next_cursor;if(!cursor)break;if(pages.has(cursor)||n===99)throw Error('pagination_incomplete');pages.add(cursor);
 }
 console.log(JSON.stringify({newInboundMessages:count,ownerOnly:true}));
}catch{console.log(JSON.stringify({error:'message_ingestion_failed'}));process.exitCode=1;}finally{await pool.end();}

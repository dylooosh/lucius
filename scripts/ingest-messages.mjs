import{ingestLinqEvent}from'../packages/message-ingress.mjs';
import{ownerHistoryEvent}from'../packages/linq-events.mjs';
import{historyDeliveryEvent,recordDelivery}from'../packages/delivery-status.mjs';
import{PgDatabase}from'../packages/ledger.mjs';
import{runtimeConfig}from'../packages/runtime-config.mjs';
const config=await runtimeConfig();
import{execFile}from'node:child_process';import{promisify}from'node:util';import pg from'pg';
const run=promisify(execFile),pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:1});
const chat=config.chatId;
try{
 const owner=(await pool.query('SELECT id FROM owners')).rows;if(owner.length!==1)throw Error('owner_not_configured');
 let cursor,count=0;const pages=new Set();
 for(let n=0;n<100;n++){
 const args=['messages','list',chat,'--json','--limit','100',...(cursor?['--cursor',cursor]:[])];
 const {stdout}=await run('/usr/local/bin/linq',args,{maxBuffer:4*1024*1024,timeout:60000});const data=JSON.parse(stdout);
 for(const m of data.messages||[]){
 const receipt=historyDeliveryEvent(m,{chatId:chat});if(receipt)await recordDelivery(new PgDatabase(pool),owner[0].id,receipt);
 const event=ownerHistoryEvent(m,config);if(!event)continue;
 const result=await ingestLinqEvent(new PgDatabase(pool),event,config);if(result.saved)count++;
 }
 cursor=data.next_cursor;if(!cursor)break;if(pages.has(cursor)||n===99)throw Error('pagination_incomplete');pages.add(cursor);
 }
 console.log(JSON.stringify({newInboundMessages:count,ownerOnly:true}));
}catch{console.log(JSON.stringify({error:'message_ingestion_failed'}));process.exitCode=1;}finally{await pool.end();}

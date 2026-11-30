import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {confirmBudget} from './budgets.mjs';
const equal=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function body(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw Error('invalid_body');
 const chunks=[];let bytes=0;
 for await(const part of req){bytes+=part.length;if(bytes>1024)throw Error('invalid_body');chunks.push(part);}
 const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).some(k=>k!=='expectedVersion'))throw Error('invalid_body');
 return parsed;
}
export function createAdminServer({db,secret,capabilities=async()=>({})}){
 if(typeof secret!=='string'||secret.length<32)throw Error('admin_token_required');
 const server=http.createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000,keepAliveTimeout:5000},async(req,res)=>{
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(!equal(req.headers.authorization,`Bearer ${secret}`)){res.writeHead(401);res.end('{"error":"unauthorized"}');return;}
  if(req.method==='GET'&&req.url==='/budgets'){
   try{const rows=await db.query('SELECT id,amount_cents,effective_date,confirmed,version FROM budget_versions ORDER BY effective_date DESC,version DESC');const owners=(await db.query('SELECT version FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');res.end(JSON.stringify({ownerVersion:Number(owners[0].version),budgets:rows.rows}));}
   catch{res.writeHead(503);res.end('{"error":"database_unavailable"}');}return;
  }
  const confirmation=/^\/budgets\/([a-zA-Z0-9-]{1,80})\/confirm$/.exec(req.url||'');
  if(req.method==='POST'&&confirmation){
   try{const parsed=await body(req),owners=(await db.query('SELECT id FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');
    res.end(JSON.stringify(await confirmBudget(db,{owner:owners[0].id,id:confirmation[1],expectedVersion:parsed.expectedVersion})));
   }catch(error){res.writeHead(error.message==='stale_version'?409:400);res.end(JSON.stringify({error:error.message==='stale_version'?'stale_version':'confirmation_rejected'}));}return;
  }
  if(req.method!=='GET'||req.url!=='/status'){res.writeHead(404);res.end('{"error":"not_available"}');return;}
  try{
   const counts=await db.query('SELECT state,count(*)::integer AS count FROM jobs GROUP BY state');
   const health=await db.query('SELECT provider,status,checked_at,error_class FROM provider_health');
   const outbox=await db.query('SELECT state,count(*)::integer AS count FROM outbox GROUP BY state');
   const items=await db.query('SELECT initialized,ingested_at,provider_updated_at,error_class FROM plaid_items');
   const questions=await db.query('SELECT state,count(*)::integer AS count FROM questions GROUP BY state');
   const held=await db.query("SELECT count(*)::integer AS count FROM jobs WHERE state='held' OR (state='running' AND attempts>=5 AND lease_until<now())");
   const delivery=await db.query('SELECT stage,count(*)::integer AS count FROM message_delivery GROUP BY stage');
   const c=await capabilities();
   res.end(JSON.stringify({delivery:delivery.rows,mode:'private-single-owner',features:{textReplies:c.liveReplies===true,reports:c.scheduledReports===true,automaticCalls:c.liveCalls===true,requestedCalls:c.ownerRequestedCalls===true,callsTemporarilyPaused:c.callsTemporarilyPaused===true},jobs:counts.rows,heldJobs:held.rows[0].count,outbox:outbox.rows,providers:health.rows,bankFreshness:items.rows,questions:questions.rows}));
  }catch{res.writeHead(503);res.end('{"error":"database_unavailable"}');}
 });
 server.maxConnections=16;server.maxRequestsPerSocket=100;
 server.on('clientError',(_error,socket)=>{if(socket.writable)socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');else socket.destroy();});
 return server;
}

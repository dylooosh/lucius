import {confirmBudget} from '../packages/budgets.mjs';
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { PgDatabase } from '../packages/ledger.mjs';
const secret=process.env.LUCIUS_ADMIN_TOKEN;
if (!secret || secret.length<32 || !process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL and a random LUCIUS_ADMIN_TOKEN of at least 32 characters.');
const db=new PgDatabase(new pg.Pool({connectionString:process.env.DATABASE_URL,max:4}));
const equal=(a,b)=>Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  if (!equal(req.headers.authorization||'',`Bearer ${secret}`)) {res.writeHead(401);res.end('{"error":"unauthorized"}');return;}
  if(req.method==='GET'&&req.url==='/budgets'){
    try{const rows=await db.query('SELECT id,amount_cents,effective_date,confirmed,version FROM budget_versions ORDER BY effective_date DESC,version DESC');const owners=(await db.query('SELECT version FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');res.end(JSON.stringify({ownerVersion:Number(owners[0].version),budgets:rows.rows}));}
    catch{res.writeHead(503);res.end('{"error":"database_unavailable"}');}return;
  }
  const confirmation=/^\/budgets\/([a-zA-Z0-9-]{1,80})\/confirm$/.exec(req.url||'');
  if(req.method==='POST'&&confirmation){
    try{
      let raw='';for await(const part of req){raw+=part;if(Buffer.byteLength(raw)>1024)throw Error('invalid_body');}
      const body=JSON.parse(raw);if(Object.keys(body).some(k=>k!=='expectedVersion'))throw Error('invalid_body');
      const owners=(await db.query('SELECT id FROM owners')).rows;if(owners.length!==1)throw Error('owner_configuration');
      const result=await confirmBudget(db,{owner:owners[0].id,id:confirmation[1],expectedVersion:body.expectedVersion});
      res.end(JSON.stringify(result));
    }catch(error){res.writeHead(error.message==='stale_version'?409:400);res.end(JSON.stringify({error:error.message==='stale_version'?'stale_version':'confirmation_rejected'}));}
    return;
  }
  if (req.method!=='GET' || req.url!=='/status') {res.writeHead(404);res.end('{"error":"not_available"}');return;}
  try {
    const counts=await db.query('SELECT state,count(*)::integer AS count FROM jobs GROUP BY state');
    const health=await db.query('SELECT provider,status,checked_at,error_class FROM provider_health');
    const outbox=await db.query('SELECT state,count(*)::integer AS count FROM outbox GROUP BY state');
    const items=await db.query('SELECT initialized,ingested_at,provider_updated_at,error_class FROM plaid_items');
    const questions=await db.query('SELECT state,count(*)::integer AS count FROM questions GROUP BY state');
    const held=await db.query("SELECT count(*)::integer AS count FROM jobs WHERE state='running' AND attempts>=5 AND lease_until<now()");
    const delivery=await db.query('SELECT stage,count(*)::integer AS count FROM message_delivery GROUP BY stage');
    res.end(JSON.stringify({delivery:delivery.rows,mode:'private-partial-deployment',jobs:counts.rows,heldJobs:held.rows[0].count,outbox:outbox.rows,providers:health.rows,bankFreshness:items.rows,questions:questions.rows}));
  } catch {res.writeHead(503);res.end('{"error":"database_unavailable"}');}
}).listen(4318,'127.0.0.1',()=>console.log('Lucius private status service listening on 127.0.0.1:4318'));

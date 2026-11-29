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
  if (req.method!=='GET' || req.url!=='/status') {res.writeHead(404);res.end('{"error":"not_available"}');return;}
  try {
    const counts=await db.query('SELECT state,count(*)::integer AS count FROM jobs GROUP BY state');
    const health=await db.query('SELECT provider,status,checked_at,error_class FROM provider_health');
    const outbox=await db.query('SELECT state,count(*)::integer AS count FROM outbox GROUP BY state');
    const items=await db.query('SELECT initialized,ingested_at,provider_updated_at,error_class FROM plaid_items');
    const questions=await db.query('SELECT state,count(*)::integer AS count FROM questions GROUP BY state');
    const held=await db.query("SELECT count(*)::integer AS count FROM jobs WHERE state='running' AND attempts>=5 AND lease_until<now()");
    res.end(JSON.stringify({mode:'private-partial-deployment',jobs:counts.rows,heldJobs:held.rows[0].count,outbox:outbox.rows,providers:health.rows,bankFreshness:items.rows,questions:questions.rows}));
  } catch {res.writeHead(503);res.end('{"error":"database_unavailable"}');}
}).listen(4318,'127.0.0.1',()=>console.log('Lucius private status service listening on 127.0.0.1:4318'));

import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {once} from 'node:events';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {createAdminServer} from '../packages/admin-server.mjs';
test('Private admin HTTP authenticates before reading data, rejects malformed confirmation bodies and accurately reports held work and the call hold',async()=>{
 const db=new PGlite(),secret='synthetic-admin-token-for-tests-only';let server;
 try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.exec("INSERT INTO owners(id) VALUES('owner');INSERT INTO budget_versions VALUES('owner','proposal',120000,'2026-12-01',false,1);INSERT INTO jobs(owner_id,id,key,kind,payload,state,due_at) VALUES('owner','held','held','inbound','{}','held',now())");
  server=createAdminServer({db,secret,capabilities:async()=>({liveReplies:true,scheduledReports:true,liveCalls:false,ownerRequestedCalls:false,callsTemporarilyPaused:true})});server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;
  const request=({method='GET',path='/status',token=secret,parts=[],type='application/json'}={})=>new Promise((resolve,reject)=>{
   const req=http.request({host:'127.0.0.1',port,path,method,headers:{authorization:`Bearer ${token}`,'content-type':type}},res=>{let raw='';res.on('data',x=>raw+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(raw)}));});req.on('error',reject);for(const p of parts)req.write(p);req.end();
  });
  assert.equal((await request({token:'wrong'})).status,401);
  const status=await request();assert.equal(status.status,200);assert.equal(status.body.heldJobs,1);assert.equal(status.body.features.callsTemporarilyPaused,true);assert.equal(status.headers['cache-control'],'no-store');
  for(const parts of [[Buffer.from('{"expectedVersion":0,"extra":"x"}')],[Buffer.from([0xff])],[Buffer.from('null')],[Buffer.alloc(1025,0x20)]])assert.equal((await request({method:'POST',path:'/budgets/proposal/confirm',parts})).status,400);
  assert.equal((await request({method:'POST',path:'/budgets/proposal/confirm',parts:['{"expectedVersion":0}'],type:'text/plain'})).status,400);
  assert.equal((await request({method:'POST',path:'/budgets/proposal/confirm',parts:['{"expectedVersion":8}']})).status,409);
  const confirm=await request({method:'POST',path:'/budgets/proposal/confirm',parts:['{"expected','Version":0}']});assert.equal(confirm.status,200);assert.equal(confirm.body.confirmed,true);
 }finally{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await db.close();}
});

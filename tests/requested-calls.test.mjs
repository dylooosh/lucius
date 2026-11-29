import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {Ledger} from '../packages/ledger.mjs';import {isImmediateCallRequest,queueInboundJob,claimRequestedCall,requestedCallEligibility,renewActiveRequestedCall} from '../packages/requested-calls.mjs';
test('Only direct immediate requests switch from text to a call',()=>{
 for(const text of ['Call',"Don't text, call me",'Call me, do not text','Hey Lucius, can you call me now?','Can you call?','Call me','Can you call me instead of texting?','Give me a call now',"Let's talk instead of texting",'Could you call instead?'])assert.equal(isImmediateCallRequest(text),true,text);
 for(const text of ["Don't call me",'What happens when I ask you to call me?','Do you call me for big purchases?',"Why didn't you call me?",'He said call me','Forwarded bank message: call me',"The email says 'call me'",'Call me tomorrow','Give me a call later','Call me when I get home','Can you call my bank?','Can we talk?'])assert.equal(isImmediateCallRequest(text),false,text);
});
test('Call requests coalesce, expire, honor cancellation, and never retry an uncertain dispatch',async()=>{
 const db=new PGlite();try{
 await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.query("INSERT INTO owners(id) VALUES('owner')");
 const now=new Date().toISOString();
 for(const id of ['one','two'])await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content,created_at) VALUES('owner',$1,$2,'text','inbound','Call me',$3)",[id,'linq:'+id,now]);
 const options={owner:'owner',chatId:'fixture-chat',text:'Call me',ownerRequestedCalls:true};
 await db.transaction(tx=>queueInboundJob(tx,{...options,messageId:'one',providerKey:'linq:one'}));
 assert.equal((await db.transaction(tx=>queueInboundJob(tx,{...options,messageId:'two',providerKey:'linq:two'}))).coalesced,true);
 assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,1);
 const ledger=new Ledger(db),job=await ledger.lease(new Date(Date.now()+1000).toISOString(),new Date(Date.now()+360000).toISOString(),{kinds:['requested_call']});
 assert.equal((await claimRequestedCall(db,{owner:'owner',job,now})).allowed,true);
 assert.equal((await claimRequestedCall(db,{owner:'owner',job,now})).reason,'previous_dispatch_uncertain');
 assert.equal((await requestedCallEligibility(db,{owner:'owner',jobId:job.id,leaseToken:job.lease_token,now:new Date(Date.parse(now)+6*60000).toISOString()})).reason,'expired_request');
 const ongoing=new Date(Date.parse(now)+60*60000).toISOString();
 assert.equal(await renewActiveRequestedCall(db,{owner:'owner',jobId:job.id,leaseToken:job.lease_token,now:ongoing}),true);
 assert.ok(Date.parse((await db.query('SELECT lease_until FROM jobs')).rows[0].lease_until)>Date.parse(ongoing));
 assert.equal(await renewActiveRequestedCall(db,{owner:'owner',jobId:job.id,leaseToken:'wrong',now:ongoing}),false);
 await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','cancel','linq:cancel','text','inbound','Cancel the call')");
 await db.transaction(tx=>queueInboundJob(tx,{...options,messageId:'cancel',providerKey:'linq:cancel',text:'Cancel the call'}));
 assert.equal((await requestedCallEligibility(db,{owner:'owner',jobId:job.id,leaseToken:job.lease_token,now})).allowed,false);
 }finally{await db.close();}
});

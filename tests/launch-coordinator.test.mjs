import test from 'node:test';import assert from 'node:assert/strict';import {launchReadiness,applyAutomaticLaunch} from '../packages/launch-coordinator.mjs';
const config={scheduledReports:false,liveCalls:false,remindersEnabled:false,alertPolicy:{enabled:false},launchCoordinator:{ownerApproved:true,authorizationId:'synthetic-authorization',conversationAccepted:true,enableScheduledReports:true}};
const args={config,owner:{settings:{accountCoverageConfirmed:true}},probe:{state:'sent'},receipt:{stage:'delivered',delivered_at:'2026-11-30T18:00Z'},sourceFresh:true,now:'2026-11-30T19:00Z'};
test('Financial launch waits for actual proactive delivery and current coverage, never mere send acceptance',()=>{
 assert.equal(launchReadiness(args).ready,true);
 for(const patch of [{sourceFresh:false},{receipt:{stage:'sent'}},{receipt:{stage:'failed'}},{probe:{state:'uncertain'}},{owner:{settings:{accountCoverageConfirmed:false}}},{config:{...config,launchCoordinator:{...config.launchCoordinator,conversationAccepted:false}}}])assert.equal(launchReadiness({...args,...patch}).ready,false);
});
test('An approved matching activation enables financial functions only, preserving the last reminder gate',()=>{
 const result=launchReadiness(args),effective=applyAutomaticLaunch(config,result);
 assert.equal(effective.liveCalls,true);assert.equal(effective.scheduledReports,true);assert.equal(effective.alertPolicy.enabled,true);assert.equal(effective.remindersEnabled,false);assert.equal(effective.alertPolicy.activatedAt,'2026-11-30T19:00:00.000Z');
 assert.equal(applyAutomaticLaunch(config,{...result,authorizationId:'another-grant'}),config);
 assert.equal(applyAutomaticLaunch({...config,launchCoordinator:{...config.launchCoordinator,ownerApproved:false}},result).liveCalls,false);
});
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {coordinateLaunch} from '../packages/launch-coordinator.mjs';
test('The durable coordinator activates exactly once after a verified receipt and records its authorization',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{accountCoverageConfirmed:true}]);
  let owner=(await db.query('SELECT * FROM owners')).rows[0];
  assert.equal((await coordinateLaunch(db,{...args,owner})).ready,false);
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state,provider_id) VALUES('owner','probe','setup:inactivity-delivery-check','text','{}','sent','synthetic-delivery')");
  await db.query("INSERT INTO message_delivery(owner_id,provider_id,stage,delivered_at) VALUES('owner','synthetic-delivery','delivered','2026-11-30T18:00Z')");
  assert.equal((await coordinateLaunch(db,{...args,owner})).activated,true);
  owner=(await db.query('SELECT * FROM owners')).rows[0];assert.equal((await coordinateLaunch(db,{...args,owner})).alreadyActivated,true);
  assert.equal((await db.query("SELECT count(*) FROM audit_log WHERE action='automatic_financial_launch'")).rows[0].count,1);
 }finally{await db.close();}
});
test('An explicitly deferred inactivity test permits launch only from a genuine owned device delivery receipt',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','003_delivery_status.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{accountCoverageConfirmed:true}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0],early={...config,launchCoordinator:{...config.launchCoordinator,deliveryAcceptance:'verified_device_delivery',inactivityTestDeferred:true,deliveryEvidenceKey:'alert:text:synthetic-acceptance'}};
  await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state,provider_id) VALUES('owner','device','alert:text:synthetic-acceptance','text','{}','sent','device-receipt')");
  assert.equal((await coordinateLaunch(db,{...args,config:early,owner})).ready,false);
  await db.query("INSERT INTO message_delivery(owner_id,provider_id,stage,delivered_at) VALUES('owner','device-receipt','delivered','2026-11-30T18:00Z')");
  assert.equal((await coordinateLaunch(db,{...args,config:{...early,launchCoordinator:{...early.launchCoordinator,inactivityTestDeferred:false}},owner})).ready,false);
  assert.equal((await coordinateLaunch(db,{...args,config:early,owner})).activated,true);
  const activation=(await db.query('SELECT settings FROM owners')).rows[0].settings.automaticLaunch;
  assert.equal(activation.inactivityDeliveryVerified,false);assert.equal(activation.deliveryEvidenceKey,'alert:text:synthetic-acceptance');
 }finally{await db.close();}
});

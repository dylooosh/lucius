import test from'node:test';import assert from'node:assert/strict';import{mkdtemp,writeFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{runtimeConfig}from'../packages/runtime-config.mjs';
test('An operator call hold disables both call paths while leaving text and other features available',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'lucius-call-hold-'));try{
  const path=join(dir,'owner.json'),hold=join(dir,'calls-disabled');await writeFile(path,JSON.stringify({chatId:'fixture-chat',phone:'+15555550123',liveReplies:true,scheduledReports:true,liveCalls:true,ownerRequestedCalls:true,remindersEnabled:true}));
  const normal=await runtimeConfig(path,{callHoldPath:hold});assert.equal(normal.liveCalls,true);assert.equal(normal.ownerRequestedCalls,true);
  await writeFile(hold,'audit hold');const paused=await runtimeConfig(path,{callHoldPath:hold});assert.equal(paused.liveCalls,false);assert.equal(paused.ownerRequestedCalls,false);assert.equal(paused.callsTemporarilyPaused,true);assert.equal(paused.liveReplies,true);assert.equal(paused.scheduledReports,true);assert.equal(paused.remindersEnabled,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});

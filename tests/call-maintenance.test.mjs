import test from'node:test';import assert from'node:assert/strict';import{mkdtemp,writeFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import{runtimeConfig}from'../packages/runtime-config.mjs';
test('An operator call hold disables both call paths while leaving text and other features available',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'lucius-call-hold-'));try{
  const path=join(dir,'owner.json'),hold=join(dir,'calls-disabled');await writeFile(path,JSON.stringify({chatId:'fixture-chat',phone:'+15555550123',liveReplies:true,scheduledReports:true,liveCalls:true,ownerRequestedCalls:true,remindersEnabled:true}));
  const normal=await runtimeConfig(path,{callHoldPath:hold});assert.equal(normal.liveCalls,true);assert.equal(normal.ownerRequestedCalls,true);
  await writeFile(hold,'audit hold');const paused=await runtimeConfig(path,{callHoldPath:hold});assert.equal(paused.liveCalls,false);assert.equal(paused.ownerRequestedCalls,false);assert.equal(paused.callsTemporarilyPaused,true);assert.equal(paused.liveReplies,true);assert.equal(paused.scheduledReports,true);assert.equal(paused.remindersEnabled,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('The operator diagnostic flag cannot bypass a call hold, before any database or SIP credential access',async()=>{
 const {execFile}=await import('node:child_process'),{promisify}=await import('node:util');const run=promisify(execFile);
 const dir=await mkdtemp(join(tmpdir(),'lucius-held-entrypoint-'));try{
  const path=join(dir,'owner.json');await writeFile(path,JSON.stringify({chatId:'fixture-chat',phone:'+15555550123',sipCallee:'sip:fixture@sip.invalid',liveReplies:false,scheduledReports:false,liveCalls:false,ownerRequestedCalls:false,callsTemporarilyPaused:true}),{mode:0o600});
  await assert.rejects(run(process.execPath,[new URL('../apps/voice-call.mjs',import.meta.url).pathname,'--approved-test'],{env:{...process.env,LUCIUS_CONFIG_PATH:path},timeout:10000}),error=>error.code===1&&/operator_call_hold/.test(error.stderr));
 }finally{await rm(dir,{recursive:true,force:true});}
});

import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {once} from 'node:events';import {finishVoiceProcess} from '../packages/voice-process.mjs';
test('Voice cleanup permits a graceful end and bounds an unresponsive native worker after hang-up',async()=>{
 for(const ignore of [false,true]){
  const code=ignore?"process.on('SIGTERM',()=>{});process.stdin.resume();setInterval(()=>{},1000);console.log('ready')":"process.stdin.on('data',()=>process.exit(0));console.log('ready')";
  const child=spawn(process.execPath,['-e',code],{detached:true,stdio:['pipe','pipe','ignore']});
  await once(child.stdout,'data');await finishVoiceProcess(child,{graceMs:50,termMs:50});
  assert.equal(ignore?child.signalCode:child.exitCode,ignore?'SIGKILL':0);
 }
});
test('lost media events release the call worker but ordinary silence remains connected',async()=>{
 const {nextVoiceEvent}=await import('../packages/voice-process.mjs');
 assert.equal((await nextVoiceEvent(()=>new Promise(()=>{}),10)).reason,'media_worker_stalled');
 assert.equal((await nextVoiceEvent(async()=>({event:'heard',text:''}),10)).event,'heard');
});

import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {runtimeConfig} from '../packages/runtime-config.mjs';
test('Piper selection preserves the existing default, accepts Joe and rejects arbitrary model paths',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'lucius-voice-config-')),path=join(directory,'owner.json');
 const fixture={chatId:'synthetic',phone:'+15550000123',liveReplies:false,scheduledReports:false,liveCalls:false};
 try{
  await writeFile(path,JSON.stringify(fixture));assert.equal((await runtimeConfig(path)).piperVoice,'en_US-norman-medium');
  await writeFile(path,JSON.stringify({...fixture,piperVoice:'en_US-joe-medium'}));assert.equal((await runtimeConfig(path)).piperVoice,'en_US-joe-medium');
  for(const piperVoice of [null,'../../other-model','unknown']){
   await writeFile(path,JSON.stringify({...fixture,piperVoice}));await assert.rejects(runtimeConfig(path),/voice_configuration/);
  }
 }finally{await rm(directory,{recursive:true,force:true});}
});

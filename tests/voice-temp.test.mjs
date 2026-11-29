import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,utimes,access,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {cleanVoiceTemps} from '../packages/voice-temp.mjs';
test('Crash-left speech scratch files expire without touching a current session or unrelated directory',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lucius-scratch-'));try{
 for(const name of ['session-old','session-current','unrelated']){await mkdir(join(root,name));await writeFile(join(root,name,'fixture.wav'),'synthetic');}
 const now=Date.now(),old=new Date(now-2*3600000);await utimes(join(root,'session-old'),old,old);await utimes(join(root,'unrelated'),old,old);
 assert.equal(await cleanVoiceTemps(root,{now}),1);await assert.rejects(access(join(root,'session-old')));await access(join(root,'session-current'));await access(join(root,'unrelated'));
 }finally{await rm(root,{recursive:true,force:true});}
});

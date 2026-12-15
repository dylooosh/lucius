import {once} from 'node:events';
const wait=ms=>new Promise(resolve=>{const timer=setTimeout(resolve,ms);timer.unref();});
export async function finishVoiceProcess(child,{graceMs=5000,termMs=1000}={}){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const exited=once(child,'exit').then(()=>true,()=>true);
 try{child.stdin.end(JSON.stringify({action:'end'})+'\n');}catch{}
 if(await Promise.race([exited,wait(graceMs).then(()=>false)]))return;
 try{process.kill(-child.pid,'SIGTERM');}catch{}
 if(await Promise.race([exited,wait(termMs).then(()=>false)]))return;
 try{process.kill(-child.pid,'SIGKILL');}catch{}
 await Promise.race([exited,wait(1000)]);
}

// Silence still produces regular "heard" events. Bound only a stalled media
// process that stops reporting events, never the duration of a conversation.
export async function nextVoiceEvent(next,timeoutMs=180000){
 let timer;
 try{
  return await Promise.race([next(),new Promise(resolve=>{
   timer=setTimeout(()=>resolve({event:'ended',reason:'media_worker_stalled'}),timeoutMs);
  })]);
 }finally{clearTimeout(timer);}
}

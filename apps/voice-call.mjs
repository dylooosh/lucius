import{formatSpeechText}from'../packages/voice-speech.mjs';
import{requestedCallEligibility}from'../packages/requested-calls.mjs';
import{chooseVoiceStyle,chooseVoicePhrase,styleWarmup}from'../packages/voice-style.mjs';
import{boundedGoodbye,concernResponse,isClosingReply}from'../packages/voice-closing.mjs';
import{appendVoiceFollowup}from'../packages/voice-turn.mjs';
import pg from'pg';import{readFile,mkdir,mkdtemp,rm}from'node:fs/promises';import{randomUUID}from'node:crypto';import{spawn}from'node:child_process';import{createInterface}from'node:readline';
import{runtimeConfig}from'../packages/runtime-config.mjs';import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{Ledger,PgDatabase}from'../packages/ledger.mjs';import{planReply,commitReply}from'../packages/conversation.mjs';import{deliverOne,recoverInterruptedSends}from'../packages/delivery.mjs';
import{nextCheckIn}from'../packages/call-state.mjs';
import{voiceOpening}from'../packages/voice-wording.mjs';
process.umask(0o077);
const cfg=await runtimeConfig();
const audioCheck=process.argv.includes('--audio-check');
const pathCheck=process.argv.includes('--audio-path-check');
if(pathCheck&&!process.argv.includes('--approved-test'))throw Error('operator_audio_check_requires_readiness');
const conversationCheck=process.argv.includes('--conversation-check'),speechTrace=process.argv.includes('--trace-assistant-speech');
if((conversationCheck||speechTrace)&&!process.argv.includes('--approved-test'))throw Error('operator_audio_check_requires_readiness');
let speechTraceDirectory;
const requestIndex=process.argv.indexOf('--requested-job'),requestedId=requestIndex<0?null:process.argv[requestIndex+1],requestLease=requestIndex<0?null:process.argv[requestIndex+2];
if(!cfg.liveCalls&&!process.argv.includes('--approved-test')&&!(cfg.ownerRequestedCalls&&requestedId&&requestLease))throw Error('live_calls_disabled');
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:4}),db=new PgDatabase(pool),ledger=new Ledger(db),lock=await pool.connect();
let child,timer,requestMonitor,requestMonitorBusy=false,sessionId,owner,feedbackQuestion,tempDirectory,closed=false,recognitionRetried=false,turn=0,wrappingUp=false,detailPrompts=0,promptCount=0,style,lastAcknowledgement,outcome={connected:false};const pending=new Map(),events=[],readers=[],mediaDiagnostics=[],modelTimings=[];
function emit(event){const waiter=readers.shift();if(waiter)waiter(event);else events.push(event);}
const next=()=>events.length?Promise.resolve(events.shift()):new Promise(resolve=>readers.push(resolve));
function speak(text,listen=true){
 const id=randomUUID();return new Promise((resolve,reject)=>{
  if(closed||!child?.stdin.writable)return reject(Error('call_ended'));
  const timeout=setTimeout(()=>{pending.delete(id);reject(Error('speech_timeout'));},60000);
  pending.set(id,{resolve:event=>{clearTimeout(timeout);if(event.ended)reject(Error('call_ended'));else resolve({id:'voice:'+sessionId+':'+id});},reject:error=>{clearTimeout(timeout);reject(error);}});
  child.stdin.write(JSON.stringify({action:'speak',id,text:formatSpeechText(text),listen})+'\n');
 });
}
async function deliver(key,listen){
 return deliverOne(db,{send:async({payload})=>speak(payload.bubbles.join(' '),listen)},{enabled:true,channels:['voice'],key});
}
async function sayClosing(text,listen=false){
 const key='voice:'+sessionId+':closing:'+promptCount++;
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4)",[owner.id,randomUUID(),key,{bubbles:[text]}]);
 return deliver(key,listen);
}
async function inviteConcerns(){wrappingUp=true;return sayClosing(style.concerns,true);}
try{
 if(!(await lock.query('SELECT pg_try_advisory_lock(719343) AS locked')).rows[0].locked)throw Error('call_busy');
 owner=(await db.query('SELECT * FROM owners')).rows[0];if(!owner)throw Error('owner_configuration');
 if(requestedId){const request=await requestedCallEligibility(db,{owner:owner.id,jobId:requestedId,leaseToken:requestLease});if(!cfg.ownerRequestedCalls||!request.allowed||!request.job.payload.dispatchStartedAt)throw Error('invalid_call_request');}
 if(owner.settings.callsOptOut&&!requestedId&&!process.argv.includes('--approved-test'))throw Error('calls_opted_out');
 const speechHealth=await fetch('http://127.0.0.1:8642/health',{signal:AbortSignal.timeout(1500)});if(!speechHealth.ok)throw Error('recognition_unavailable_before_dial');
 await recoverInterruptedSends(db,{channels:['voice']});
 const lastStyle=(await db.query("SELECT detail FROM audit_log WHERE owner_id=$1 AND action='voice_style' ORDER BY created_at DESC LIMIT 1",[owner.id])).rows[0]?.detail;
 style=chooseVoiceStyle(lastStyle);
 const key=await readFile('/etc/lucius/credential.key'),auth=new EncryptedCredentialStore('/var/lib/lucius/auth',key);
 const sipStore=new EncryptedCredentialStore('/var/lib/lucius/sip-auth',key),sip=await sipStore.withLock(()=>sipStore.read());
 if(sip.callee!==cfg.sipCallee)throw Error('unexpected_voice_destination');
 if(audioCheck){feedbackQuestion={id:'voice-check:'+randomUUID(),text:'How do I sound now?'};await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES($1,$2,'open',$3)",[owner.id,feedbackQuestion.id,feedbackQuestion.text]);}
 if(requestedId||conversationCheck){const readiness=await planReply({db,owner,auth,message:'Check that conversation inference is available for an owner-requested phone call. Reply briefly without a question or state change.',channel:'voice',channelCapabilities:{ownerRequestedCalls:cfg.ownerRequestedCalls,automaticCalls:cfg.liveCalls},conversationPhase:'wrap_up'});if(readiness.intent)throw Error('invalid_call_readiness');}
 let opening=requestedId||conversationCheck?{reply:style.greeting+' '+style.detail,intent:null,questions:[]}:pathCheck?{reply:'Audio path check',intent:null,questions:[]}:audioCheck?{reply:voiceOpening([feedbackQuestion]),intent:null,questions:[feedbackQuestion]}:await planReply({db,owner,auth,message:'Begin a brief voice check-in. Ask only the single highest-priority unresolved question. Do not list the allocation.',channel:'voice',channelCapabilities:{ownerRequestedCalls:cfg.ownerRequestedCalls,automaticCalls:cfg.liveCalls}});
 if(opening.intent||opening.reply.length>700)throw Error('invalid_opening');
 opening.reply=pathCheck?'Audio path check':requestedId||conversationCheck?style.greeting+' '+style.detail:voiceOpening(opening.questions,{greeting:audioCheck?"Hey, it's Lucius.":style.greeting});
 sessionId=randomUUID();await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_style',$3,$4)",[randomUUID(),owner.id,sessionId,style]);await db.query("INSERT INTO call_sessions(owner_id,id,state,question_ids) VALUES($1,$2,'preparing',$3)",[owner.id,sessionId,JSON.stringify(opening.questions.map(q=>q.id))]);
 if(requestedId)await db.query("UPDATE jobs SET payload=jsonb_set(payload,'{callSessionId}',$3::jsonb) WHERE owner_id=$1 AND id=$2",[owner.id,requestedId,JSON.stringify(sessionId)]);
 await mkdir('/var/lib/lucius/voice-tmp',{recursive:true,mode:0o700});tempDirectory=await mkdtemp('/var/lib/lucius/voice-tmp/session-');
 if(speechTrace){await mkdir('/var/lib/lucius/voice-diagnostics',{recursive:true,mode:0o700});speechTraceDirectory=await mkdtemp('/var/lib/lucius/voice-diagnostics/session-');}
 child=spawn('/var/lib/lucius/voice-build/venv/bin/python',['/opt/lucius/voice/bridge.py'],{stdio:['pipe','pipe','ignore'],detached:true,env:{...process.env,TMPDIR:tempDirectory}});
 child.stdin.on('error',()=>{});
 if(requestedId)requestMonitor=setInterval(async()=>{if(requestMonitorBusy||closed)return;requestMonitorBusy=true;try{const row=(await db.query('SELECT state FROM jobs WHERE owner_id=$1 AND id=$2',[owner.id,requestedId])).rows[0];if(row?.state==='cancelled'){try{process.kill(-child.pid,'SIGTERM');}catch{}}}catch{}finally{requestMonitorBusy=false;}},1000);
 timer=setTimeout(()=>{try{process.kill(-child.pid,'SIGTERM');}catch{}},requestedId?600000:240000);
 createInterface({input:child.stdout}).on('line',line=>{
  if(!line.startsWith('LUCIUS:')||line.length>25000)return;
  try{const event=JSON.parse(line.slice(7));if(event.event==='spoke'){mediaDiagnostics.push({interrupted:event.interrupted===true,media:event.media||{},timing:event.timing||{}});pending.get(event.id)?.resolve(event);pending.delete(event.id);}else emit(event);}catch{}
 });
 child.on('error',()=>emit({event:'ended',reason:'voice_unavailable'}));
 child.on('exit',()=>{closed=true;for(const p of pending.values())p.reject(Error('call_ended'));pending.clear();emit({event:'ended',reason:'disconnected'});});
 if(requestedId&&!(await requestedCallEligibility(db,{owner:owner.id,jobId:requestedId,leaseToken:requestLease})).allowed)throw Error('call_request_cancelled');
 child.stdin.write(JSON.stringify({...sip,publicIp:cfg.publicIp,audioCheck,assistantSpeechTrace:speechTraceDirectory,warmup:audioCheck?[]:styleWarmup(style)})+'\n');
 for(;;){
  const event=await next();if(event.event==='dialing'){console.log(JSON.stringify({voiceDialing:true}));continue;}
  if(event.event==='ended'){outcome={...outcome,reason:event.reason,sipStatus:event.sipStatus||null,sipState:event.sipState??null,phase:event.phase||null,errorType:event.errorType||null};console.log(JSON.stringify({voiceOutcome:outcome}));break;}
  if(event.event==='connected'){
   outcome.connected=true;
   console.log(JSON.stringify({voiceConnected:true,codec:event.codec||'unknown',codecClockRate:event.codecClockRate||null}));
   const current=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
   if(!audioCheck&&!pathCheck&&!conversationCheck&&!requestedId&&Number(current.version)!==Number(owner.version)){owner=current;opening=await planReply({db,owner,auth,message:'Begin a brief voice check-in using the current open question only.',channel:'voice',channelCapabilities:{ownerRequestedCalls:cfg.ownerRequestedCalls,automaticCalls:cfg.liveCalls}});if(opening.intent)throw Error('invalid_opening');opening.reply=requestedId?style.greeting+' '+style.detail:voiceOpening(opening.questions,{greeting:audioCheck?"Hey, it's Lucius.":style.greeting});}
   if(requestedId)owner=current;
   await db.query("UPDATE call_sessions SET state='connected' WHERE owner_id=$1 AND id=$2",[owner.id,sessionId]);
   if(pathCheck){
    const clip='Your budget is two thousand dollars. Is there anything else you want to talk through?';
    await sayClosing("Hey, it's Lucius. This is an audio check using a sample sentence. Start on speaker.");
    await sayClosing(clip);
    await sayClosing("Now switch off speaker and hold the phone to your ear. I will repeat the same clip in five seconds.");
    await new Promise(resolve=>setTimeout(resolve,5000));
    await sayClosing(clip);
    await sayClosing("That is the audio check. Thanks for helping me track this down. Talk soon.");
    break;
   }
   const outKey='voice:'+sessionId+':opening';await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4)",[owner.id,randomUUID(),outKey,{bubbles:[opening.reply]}]);
   if((await deliver(outKey,true)).uncertain)break;
  }
  if(event.event!=='heard')continue;
  if(event.ended)break;
  if(!event.text?.trim()){
   if(['uncertain','unavailable'].includes(event.recognitionStatus)){
    const repeat=!recognitionRetried;recognitionRetried=true;
    const key='voice:'+sessionId+':recognition-'+(repeat?'retry':'held');
    const text=repeat?"I didn't catch that, could you say it once more?":"I couldn't make that out, so let's leave it there.";
    await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4) ON CONFLICT DO NOTHING",[owner.id,randomUUID(),key,{bubbles:[text]}]);
    if((await deliver(key,repeat)).uncertain||!repeat)break;
    continue;
   }
   if(wrappingUp)await sayClosing(style.goodbye);
   break;
  }
  turn++;const messageId=randomUUID(),providerKey='voice:'+sessionId+':'+turn;
  await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES($1,$2,$3,'voice','inbound',$4)",[owner.id,messageId,providerKey,event.text.slice(0,2000)]);
  owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
  if(/\b(?:stop calling|do not call|don['’]t call|no more calls)\b/i.test(event.text)){
   await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'stop_calls'},ackPayload:{bubbles:['Calls are off. Goodbye.']}});
   await deliver('ack:'+providerKey,false);break;
  }
  if(audioCheck){
   await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'answer_question',questionId:feedbackQuestion.id,answer:event.text.slice(0,2000)},ackPayload:{bubbles:['Thanks for checking that with me.']}});
   await deliver('ack:'+providerKey,false);break;
  }
  if(wrappingUp){
   const response=concernResponse(event.text);
   if(response==='done'){await sayClosing(style.goodbye);break;}
   if(response==='detail'){
    if(detailPrompts++>=2){await sayClosing(boundedGoodbye);break;}
    if((await sayClosing(style.detail,true)).uncertain)break;
    continue;
   }
  }
  const busy=/\b(?:busy|not now|later|stop|hang up|goodbye)\b/i.test(event.text);
  if(busy){
   const questions=(await db.query("SELECT id FROM questions WHERE owner_id=$1 AND state='open'",[owner.id])).rows;
   if(questions.length)await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'defer_questions',questionIds:questions.map(q=>q.id),until:nextCheckIn(new Date())},ackPayload:{bubbles:[style.busy]}});
   else await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4)",[owner.id,randomUUID(),'ack:'+providerKey,{bubbles:['Understood. Goodbye.']}]);
   await deliver('ack:'+providerKey,false);break;
  }
  const planningStarted=Date.now();
  const plan=await planReply({db,owner,auth,message:event.text,channel:'voice',channelCapabilities:{ownerRequestedCalls:cfg.ownerRequestedCalls,automaticCalls:cfg.liveCalls},conversationPhase:wrappingUp?'wrap_up':'normal'});
  modelTimings.push({phase:wrappingUp?'concern':'routine',seconds:(Date.now()-planningStarted)/1000});
  if(plan.reply.length>700)throw Error('voice_reply_too_long');
  await commitReply({db,ledger,owner,messageId,key:'reply:'+providerKey,...plan,channel:'voice'});
  const keyToSend=plan.intent?'ack:'+providerKey:'reply:'+providerKey;
  if(plan.intent&&['answer_question','annotate_transaction'].includes(plan.intent.type)){
   lastAcknowledgement=lastAcknowledgement?chooseVoicePhrase('acknowledgement',lastAcknowledgement):style.acknowledgement;
   await db.query("UPDATE outbox SET payload=$3 WHERE owner_id=$1 AND key=$2 AND state='queued'",[owner.id,keyToSend,{bubbles:[lastAcknowledgement]}]);
  }
  if(plan.shouldEndCall||isClosingReply(plan.reply)){await deliver(keyToSend,false);break;}
  if(wrappingUp){
   detailPrompts=0;
   const listen=!plan.intent&&plan.reply.includes('?');
   if((await deliver(keyToSend,listen)).uncertain)break;
   if(listen)continue;
   if(plan.intent&&['stop_calls','defer_questions'].includes(plan.intent.type))break;
   if((await sayClosing(style.more,true)).uncertain)break;
   continue;
  }
  const listen=turn<3&&(plan.intent?!['stop_calls','defer_questions'].includes(plan.intent.type)&&await appendVoiceFollowup(db,{ownerId:owner.id,key:keyToSend}):plan.reply.includes('?'));
  if((await deliver(keyToSend,listen)).uncertain)break;
  if(!listen){
   if(plan.intent&&['stop_calls','defer_questions'].includes(plan.intent.type))break;
   if((await inviteConcerns()).uncertain)break;
  }
 }
}catch(error){console.log(JSON.stringify({voiceHeld:true,error:error.code||'conversation_unavailable'}));process.exitCode=1;}
finally{
 if(child&&!closed){if(outcome.connected)await new Promise(resolve=>setTimeout(resolve,800));child.stdin.end(JSON.stringify({action:'end'})+'\n');await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{try{process.kill(-child.pid,'SIGTERM');}catch{}resolve();},5000).unref();});}
 clearTimeout(timer);clearInterval(requestMonitor);
 if(tempDirectory)await rm(tempDirectory,{recursive:true,force:true});
 if(feedbackQuestion)await db.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=$2 AND state='open'",[owner.id,feedbackQuestion.id]);
 if(sessionId)await db.query("UPDATE call_sessions SET state='ended' WHERE owner_id=$1 AND id=$2",[owner.id,sessionId]);
 if(sessionId&&mediaDiagnostics.length)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_media_diagnostics',$3,$4)",[randomUUID(),owner.id,sessionId,{turns:mediaDiagnostics,modelTimings}]);
 if(sessionId&&speechTraceDirectory)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_assistant_trace',$3,$4)",[randomUUID(),owner.id,sessionId,{directory:speechTraceDirectory,ownerAudioRetained:false}]);
 if(sessionId)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_call_outcome',$3,$4)",[randomUUID(),owner.id,sessionId,outcome]);
 await lock.query('SELECT pg_advisory_unlock(719343)');lock.release();await pool.end();
 console.log(JSON.stringify({voiceSessionEnded:true,receivedTurns:turn}));
}

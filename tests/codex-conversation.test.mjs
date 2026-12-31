import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';import{handleCodexConversation,selectCodexRoute,isCodexRequest,validateCodexWords}from'../packages/codex-conversation.mjs';
const response=p=>({output:[{content:[{type:'output_text',text:JSON.stringify(p)}]}]});
async function fixture(){const db=new PGlite();await db.exec(await readFile(new URL('../migrations/001_core.sql',import.meta.url),'utf8'));await db.exec("INSERT INTO owners(id) VALUES('owner');CREATE SCHEMA codex_bridge;CREATE TABLE codex_bridge.routes(code text,project text,title text,description text,updated_at timestamptz DEFAULT now());CREATE TABLE codex_bridge.commands(id text,code text,body text,receipt text);CREATE TABLE codex_bridge.pending(owner_id text PRIMARY KEY,source_message text,task text,candidates jsonb,last_question text,expires_at timestamptz);INSERT INTO codex_bridge.routes(code,project,title,description) VALUES('A1B2C3D4','Example Project','Audit the script','Scheduler and script audit')");let id=0;const send=async(message,plan,extra={})=>{const mid='m'+id++;await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner',$1,$2,'text','inbound',$3)",[mid,'linq:'+mid,message]);return handleCodexConversation({db,owner:{id:'owner'},messageId:mid,message,infer:async(_a,req)=>{extra.packet?.(JSON.parse(req.input[1].content),req);return response(plan);}});};return{db,send};}
const clarify={action:'clarify',route:null,candidates:[],reply:'Which project?',acknowledgement:''},sendPlan={action:'send',route:'A1B2C3D4',candidates:[],reply:'',acknowledgement:'Got it.'};
test('A conversational clarification retains the original task, then queues only the uniquely named project without an early sent receipt',async()=>{const{db,send}=await fixture();try{await send('Tell Codex to audit the Apps Script.',clarify);assert.equal((await db.query('SELECT task FROM codex_bridge.pending')).rows[0].task,'Tell Codex to audit the Apps Script.');await send('Example Project',sendPlan);const c=(await db.query('SELECT * FROM codex_bridge.commands')).rows[0];assert.match(c.body,/Tell Codex to audit the Apps Script/);assert.equal(c.receipt,'Got it.');assert.equal((await db.query('SELECT count(*) FROM outbox')).rows[0].count,1);assert.equal((await db.query('SELECT count(*) FROM codex_bridge.pending')).rows[0].count,0);}finally{await db.close();}});
test('Unrelated financial messages remain ordinary Lucius messages while a Codex task is awaiting clarification',async()=>{const{db,send}=await fixture();try{await send('Tell Codex to audit the script.',clarify);const r=await send('What is my grocery budget?',{...clarify,action:'ignore'});assert.equal(r.handled,false);assert.equal((await db.query('SELECT count(*) FROM codex_bridge.commands')).rows[0].count,0);assert.equal((await db.query('SELECT count(*) FROM codex_bridge.pending')).rows[0].count,1);}finally{await db.close();}});
test('Ambiguous projects require a named chat confirmation, and an unnamed question cannot authorize a hidden candidate',async()=>{const{db,send}=await fixture();try{await db.exec("INSERT INTO codex_bridge.routes(code,project,title) VALUES('DEADBEEF','Example Project','Other script')");await send('Tell Codex to audit Example Project.',{...clarify,candidates:['A1B2C3D4'],reply:'Do you mean Audit the script, about the scheduler?'});await send('Yes',sendPlan);assert.equal((await db.query('SELECT code FROM codex_bridge.commands')).rows[0].code,'A1B2C3D4');}finally{await db.close();}
 const{db:d,send:s}=await fixture();try{await s('Tell Codex to audit the script.',{...clarify,candidates:['A1B2C3D4']});assert.deepEqual((await d.query('SELECT candidates FROM codex_bridge.pending')).rows[0].candidates,[]);await assert.rejects(s('Yes',sendPlan),/unconfirmed_codex_destination/);}finally{await d.close();}});
test('Backend route checks reject negation, hypothetical requests, ambiguous project names, financial questions and invented destinations',()=>{const routes=[{code:'A1B2C3D4',project:'Example',title:'Script audit'}];for(const m of ["Don't tell Codex to audit Example",'What if I tell Codex to audit Example?'])assert.equal(isCodexRequest(m),false);assert.equal(selectCodexRoute({message:'What is my Example budget?',routes,pending:{candidates:[]},proposed:'A1B2C3D4'}),null);assert.equal(selectCodexRoute({message:'Example',routes:[...routes,{code:'DEADBEEF',project:'Example',title:'Other'}],proposed:'A1B2C3D4'}),null);assert.throws(()=>validateCodexWords('Use A1B2C3D4',routes));assert.throws(()=>validateCodexWords('I updated your budget.',routes));assert.throws(()=>validateCodexWords("The relay isn’t allowing me to send to any Codex chat right now.",routes),/unsupported_codex_outage_claim/);});
test('A reply to a just-delivered Codex question is held for a named-chat confirmation before forwarding',async()=>{const{db,send}=await fixture();try{await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner','notice','operational:fixture','text',$1,'sent')",[{codexAttention:{kind:'question',route:'A1B2C3D4'}}]);await db.exec("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','alert','outbound:operational:fixture','text','outbound','Codex has a question in Example Project.')");await send('Use SQLite instead.',{...clarify,candidates:['A1B2C3D4'],reply:'Should I send that to Audit the script in Example Project?'});assert.equal((await db.query('SELECT count(*) FROM codex_bridge.commands')).rows[0].count,0);await send('Yes',sendPlan);assert.match((await db.query('SELECT body FROM codex_bridge.commands')).rows[0].body,/Use SQLite instead/);}finally{await db.close();}});
test('Mixed financial messages cannot be dispatched as an entire Codex instruction',async()=>{const{db,send}=await fixture();try{await assert.rejects(send('Tell Codex to audit Example Project. Also my balance is low.',sendPlan),/unconfirmed_codex_destination/);assert.equal((await db.query('SELECT count(*) FROM codex_bridge.commands')).rows[0].count,0);}finally{await db.close();}});

test('Casual affirmative yessir authorizes only the single explicitly confirmed destination',()=>{const routes=[{code:'A1B2C3D4',project:'Example',title:'Audit script'}];for(const message of ['yessir','yes sir','yes please','sounds good'])assert.equal(selectCodexRoute({message,routes,pending:{candidates:['A1B2C3D4']},proposed:'A1B2C3D4'}),'A1B2C3D4');assert.equal(selectCodexRoute({message:'yessir',routes,pending:{candidates:[]},proposed:'A1B2C3D4'}),null);});

test('An authenticated yes to an actual phone-originated Codex question uses its exact chat without an extra refusal',async()=>{const{db,send}=await fixture();try{await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner','permission','operational:phone-question','text',$1,'sent')",[{codexAttention:{kind:'question',route:'A1B2C3D4',command:'12345678-1234-1234-1234-123456789abc'}}]);await db.exec("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','permission-text','outbound:operational:phone-question:bubble:1','text','outbound','May I deploy the email notification?')");await send('yes',sendPlan);assert.equal((await db.query('SELECT body FROM codex_bridge.commands')).rows[0].body,'yes');}finally{await db.close();}});
test('A unique abbreviated chat title resolves the pending destination without routing metadata in the task',()=>{const routes=[{code:'A1B2C3D4',project:'Example',title:'Fix scheduler and audit script'}];assert.equal(selectCodexRoute({message:'fix scheduler',routes,pending:{candidates:[]},proposed:'A1B2C3D4'}),'A1B2C3D4');});
test('A real question event from a desktop chat binds a reply, while another pending route takes priority',()=>{
 const routes=[{code:'1234ABCD',project:'Example',title:'Fix export'}];
 const args={routes,attention:{kind:'question',event:'a'.repeat(64),route:'1234ABCD'},message:'yes',proposed:'1234ABCD'};
 assert.equal(selectCodexRoute(args),'1234ABCD');
 assert.equal(selectCodexRoute({...args,pending:{candidates:['FFFFEEEE']}}),null);
});
test('Two delivered reminders survive listing, generic rephrasing and a named project exactly once',async()=>{
 const {db,send}=await fixture();
 try{
  for(const id of ['a','b']){
   await db.query("INSERT INTO jobs(owner_id,id,key,kind,payload,state,due_at) VALUES('owner',$1,$1,'reminder',$2,'done',now())",[id,{text:'Run task '+id}]);
   await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload,state) VALUES('owner',$1,$1,'text',$2,'sent')",[id,{reminderId:id}]);
   await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner',$1,'outbound:'||$1,'text','outbound','reminder')",[id]);
  }
  await db.exec("UPDATE messages SET created_at=now()-interval '41 minutes'+case when id='b' then interval '14 seconds' else interval '0 seconds' end");
  await send('Queue up both messages to Codex',clarify);
  for(const msg of ['which projects?', 'show all Codex chat options','send a message to codex','which title?','the project'])await send(msg,clarify);
  await send('Example Project',sendPlan);
  const commands=(await db.query('SELECT body FROM codex_bridge.commands')).rows;
  assert.equal(commands.length,1);assert.match(commands[0].body,/Run task a.*Run task b/s);
 }finally{await db.close();}
});
test('A shared project name alone cannot bind a yes to a hidden chat',async()=>{
 const {db,send}=await fixture();
 try{
  await db.exec("INSERT INTO codex_bridge.routes(code,project) VALUES('DEADBEEF','Example Project')");
  await send('Tell Codex to review Example Project.',{...clarify,candidates:['A1B2C3D4'],reply:'Do you mean Example Project?'});
  await assert.rejects(send('yes',sendPlan),/unconfirmed_codex_destination/);
  assert.equal((await db.query('SELECT * FROM codex_bridge.commands')).rows.length,0);
 }finally{await db.close();}
});
test('Production work and status use the designated chat without calling inference, and status never creates a task',async()=>{
 const {db,send}=await fixture();try{
  await db.exec("ALTER TABLE codex_bridge.routes ADD COLUMN primary_chat boolean DEFAULT false;UPDATE codex_bridge.routes SET project='Video',primary_chat=true,description='2026-11-20T18:00:00Z Update — Rendering the trailer';INSERT INTO codex_bridge.routes(code,project,title) VALUES('AAAABBBB','Video','Analyze thumbnails')");
  const check={packet:()=>assert.fail('no inference needed')};
  await send('Have Codex generate and upload my Video episode',null,check);
  await send('What’s the latest on Video?',null,check);
  assert.deepEqual((await db.query('SELECT code FROM codex_bridge.commands')).rows,[{code:'A1B2C3D4'}]);
  assert.match((await db.query('select payload from outbox')).rows[0].payload.bubbles[0],/Rendering the trailer/);
 }finally{await db.close();}
});

import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{Ledger}from'../packages/ledger.mjs';import{planReply}from'../packages/conversation.mjs';import{validateIntent}from'../packages/planning.mjs';import{conversationWindow}from'../packages/conversation-window.mjs';
const intent={type:'save_owner_guideline',ruleId:null,scope:'communication',title:'Avoid repeated caveats',text:'Do not repeat an unchanged feed caveat within the same exchange unless it affects a decision.',confirmed:true};
async function fixture(){const db=new PGlite();for(const f of ['001_core.sql','002_liabilities.sql','004_provider_incidents.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:200000,spendingBudgetEffectiveDate:'2026-11-01'}]);await db.query("INSERT INTO owners(id,settings) VALUES('other','{}')");return db;}
const response=value=>({output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]});
test('Durable owner guidelines are versioned, editable, removable and owner-isolated without changing operational settings',async()=>{
 const db=await fixture();try{const ledger=new Ledger(db),settings=(await db.query("SELECT settings FROM owners WHERE id='owner'")).rows[0].settings;
 const apply=(i,n,version)=>ledger.applyIntent({owner:'owner',messageId:n,providerKey:n,channel:'text',content:'Explicit synthetic preference',expectedVersion:version,intent:i,queueAcknowledgement:false});
 await apply(intent,'first',0);let rule=(await db.query("SELECT * FROM rules WHERE owner_id='owner'")).rows[0];assert.equal(rule.definition.text,intent.text);
 await apply({...intent,ruleId:rule.id,text:'Use a relevant caveat once; repeat only if material.'},'edit',1);
 assert.equal((await db.query('SELECT count(*) FROM rule_revisions')).rows[0].count,2);assert.equal((await db.query('SELECT count(*) FROM rules')).rows[0].count,1);
 await assert.rejects(ledger.applyIntent({owner:'other',messageId:'wrong',providerKey:'wrong',channel:'text',content:'Replace',expectedVersion:0,intent:{...intent,ruleId:rule.id},queueAcknowledgement:false}),/unowned_owner_guideline/);
 await apply({type:'revoke_rule',ruleId:rule.id},'forget',2);assert.ok((await db.query('SELECT revoked_at FROM rules')).rows[0].revoked_at);assert.deepEqual((await db.query("SELECT settings FROM owners WHERE id='owner'")).rows[0].settings,settings);assert.equal((await db.query('SELECT count(*) FROM audit_log')).rows[0].count,3);
 }finally{await db.close();}
});
test('Guideline writes reject unconfirmed, malformed, operational and non-owned replacements',()=>{
 const context={version:0,expectedVersion:0,guidelineIds:['owned'],ruleIds:['owned']};
 for(const change of [{confirmed:false},{scope:'alert_controls'},{text:''},{text:'x'.repeat(1201)},{title:'bad\nlabel'},{ruleId:'foreign'},{ruleId:undefined},{execute:'code'}])assert.throws(()=>validateIntent({...intent,...change},context));
 assert.doesNotThrow(()=>validateIntent({...intent,ruleId:'owned'},context));
});
test('Guidelines survive outside recent history and reach normal, analysis, focused-reminder and voice-opening packets',async()=>{
 const db=await fixture();try{await new Ledger(db).applyIntent({owner:'owner',messageId:'source',providerKey:'source',channel:'text',content:'Remember this preference',expectedVersion:0,intent,queueAcknowledgement:false});
 for(let i=0;i<25;i++)await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner',$1,$1,'text','inbound','Unrelated synthetic message')",['later-'+i]);
 const owner=(await db.query("SELECT * FROM owners WHERE id='owner'")).rows[0];
 for(const options of [{message:'Hello'},{message:'Remind me to stretch tomorrow at 2pm',channelCapabilities:{remindersEnabled:true}},{message:'Hello',channel:'voice',voiceSession:{phase:'opening',ownerRequested:true}},{message:'Explain the result',analysisResults:[{error:'no_results',request:{type:'analyze_transactions'}}]}]){
 let packet,system;await planReply({db,owner,...options,infer:async(_a,r)=>{packet=JSON.parse(r.input[1].content);system=r.input[0].content;return response(options.channel==='voice'?{reply:'Hello.',intent_json:null}:{bubbles:['Hello.'],question_ids:[],intent_json:null});}});
 assert.equal(packet.data.ownerGuidelines[0].text,intent.text);assert.ok(system.includes('save_owner_guideline'));assert.ok(system.includes('cannot execute code'));assert.ok(packet.data.history.every(m=>m.content!=='Remember this preference'));
 }
 }finally{await db.close();}
});
test('A model preference action commits before any saved receipt and revoked guidelines disappear from context',async()=>{
 const db=await fixture();try{let owner=(await db.query("SELECT * FROM owners WHERE id='owner'")).rows[0];
 const plan=await planReply({db,owner,message:'Remember my preference',infer:async()=>response({bubbles:['Saved it.'],question_ids:[],intent_json:JSON.stringify(intent)})});assert.equal(plan.intent.type,'save_owner_guideline');assert.equal((await db.query('SELECT count(*) FROM rules')).rows[0].count,0);
 await new Ledger(db).applyIntent({owner:'owner',messageId:'save',providerKey:'save',channel:'text',content:'Explicit preference',expectedVersion:0,intent:plan.intent});
 assert.equal((await db.query('SELECT payload FROM outbox')).rows[0].payload.saved,true);
 const rule=(await db.query('SELECT id FROM rules')).rows[0];await new Ledger(db).applyIntent({owner:'owner',messageId:'forget',providerKey:'forget',channel:'text',content:'Forget it',expectedVersion:1,intent:{type:'revoke_rule',ruleId:rule.id},queueAcknowledgement:false});
 owner=(await db.query("SELECT * FROM owners WHERE id='owner'")).rows[0];let packet;await planReply({db,owner,message:'What do you remember?',infer:async(_a,r)=>{packet=JSON.parse(r.input[1].content);return response({bubbles:['No saved preferences.'],question_ids:[],intent_json:null});}});assert.deepEqual(packet.data.ownerGuidelines,[]);
 }finally{await db.close();}
});
test('Conversation boundaries use a four-hour inactivity gap, isolate owners and do not reset on midnight',async()=>{
 const db=await fixture();try{const add=async(id,at,owner='owner')=>db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content,created_at) VALUES($1,$2,$2,'text','inbound','Synthetic',$3)",[owner,id,at]);
 await add('one','2026-11-30T23:00:00Z');await add('two','2026-12-01T00:30:00Z');await add('foreign','2026-12-01T04:29:00Z','other');
 let c=await conversationWindow(db,'owner',{now:'2026-12-01T04:29:00Z'});assert.equal(c.startedAt,'2026-11-30T23:00:00.000Z');assert.equal(c.newAfterInactivity,false);
 c=await conversationWindow(db,'owner',{now:'2026-12-01T04:30:00Z'});assert.equal(c.newAfterInactivity,true);
 await add('new','2026-12-01T05:00:00Z');c=await conversationWindow(db,'owner',{now:'2026-12-01T05:01:00Z'});assert.equal(c.startedAt,'2026-12-01T05:00:00.000Z');assert.equal(c.newAfterInactivity,false);
 }finally{await db.close();}
});

import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';import{Ledger}from'../packages/ledger.mjs';import{refreshCommittedTextReply}from'../packages/text-commit.mjs';import{planReply,commitReply}from'../packages/conversation.mjs';import{renderReply}from'../packages/reply-facts.mjs';import{reminderWhen}from'../packages/reminder-confirmation.mjs';
const response=v=>({output:[{content:[{type:'output_text',text:JSON.stringify(v)}]}]});
test('Reminder time references use Pacific calendar days across DST and omit unnecessary year labels',()=>{
 assert.equal(reminderWhen('2026-12-02T02:00:00Z','2026-12-01T22:00:00Z'),'6 PM today');
 assert.equal(reminderWhen('2027-03-15T01:00:00Z','2027-03-14T07:30:00Z'),'6 PM tomorrow');
 assert.match(reminderWhen('2027-01-03T02:15:00Z','2026-12-01T22:00:00Z'),/6:15 PM.*2027/);
});
test('Only a committed existing reminder permits a delivery promise; other future actions remain blocked',()=>{
 assert.throws(()=>renderReply("I’ll remind you at {{when}}.",{when:'6 PM today'},{allowConversationQuestions:true}),/uncommitted_future_action/);
 assert.equal(renderReply("I’ll remind you at {{when}}.",{when:'6 PM today'},{committedType:'create_reminder',allowSavedReminderPromise:true}),"I’ll remind you at 6 PM today.");
 assert.throws(()=>renderReply("I’ll call you at {{when}}.",{when:'6 PM today'},{committedType:'create_reminder',allowSavedReminderPromise:true}),/uncommitted_future_action/);
});
test('The real commit and refresh path generates a focused natural reminder confirmation from the saved job without changing it',async()=>{
 const db=new PGlite();try{for(const f of ['001_core.sql','002_liabilities.sql','004_provider_incidents.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const policy={textThresholdCents:10500,callThresholdCents:20500,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer']};
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{remindersEnabled:true,notificationPolicy:policy,spendingBudgetCents:200000}]);await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES('owner','request','request','text','inbound','Remind me to review my internet bill at six tomorrow')");
 const owner=(await db.query('SELECT * FROM owners')).rows[0],intent={type:'create_reminder',text:'Review my Example Internet bill.',dueAt:'2028-12-02T02:00:00Z',timeConfirmed:true};
 await commitReply({db,ledger:new Ledger(db),owner,messageId:'request',key:'reply:request',intent});
 const before=(await db.query("SELECT payload,due_at FROM jobs WHERE kind='reminder'")).rows[0];let packet,system;
 const r=await refreshCommittedTextReply({db,ownerId:'owner',messageId:'request',message:'Remind me to review my internet bill at six tomorrow',intent,planner:opts=>planReply({...opts,infer:async(_a,req)=>{packet=JSON.parse(req.input[1].content);system=req.input[0].content;return response({bubbles:["Got it. I’ll remind you {{reminder.when}} to review your Example Internet bill."],question_ids:[],intent_json:null});}})});
 assert.equal(r.textContextMode,'reminder');assert.equal(packet.data.facts,undefined);assert.equal(packet.data.committedChange.reminder.text,intent.text);assert.ok(system.includes('already committed'));assert.ok(r.reply.includes('I’ll remind you'));assert.deepEqual((await db.query("SELECT payload,due_at FROM jobs WHERE kind='reminder'")).rows[0],before);assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,1);assert.equal((await db.query('SELECT payload FROM outbox')).rows[0].payload.bubbles[0],r.reply);
 }finally{await db.close();}
});

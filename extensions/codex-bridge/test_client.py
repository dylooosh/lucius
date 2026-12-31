import importlib.util,unittest,tempfile,json,subprocess
from pathlib import Path
s=importlib.util.spec_from_file_location('client',Path(__file__).with_name('client.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
THREAD='12345678-1234-1234-1234-123456789abc';MID='abcdef12-1234-1234-1234-123456789abc'
class Client(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.db=m.connect(Path(self.tmp.name));self.code=m.register(self.db,THREAD,'/private/Fixture Project')
 def tearDown(self):self.db.close();self.tmp.cleanup()
 def cmd(self,**kw):return dict({'id':MID,'route':self.code,'body':'Use sqlite; $(touch /tmp/never-run) is literal text.','lease':MID},**kw)
 def test_admin_identity_rejected_before_connecting(self):
  for cfg in [{'host':'ubuntu@example.invalid','key':'/tmp/deployment-key'},{'host':'lucius-notify@example.invalid','key':'/tmp/deployment-key'}]:
   with self.assertRaisesRegex(RuntimeError,'unsafe_bridge_identity'):m.rpc(cfg,{'op':'poll'})
 def test_routes_require_uuid(self):self.assertIsNone(m.register(self.db,'project-name','/private/Other'));self.assertIsNone(m.register(self.db,THREAD,'relative'))
 def test_exact_thread_no_shell(self):
  seen=[]
  def run(args,**kw):seen.append((args,kw));return subprocess.CompletedProcess(args,0,'','')
  self.assertEqual(m.forward(self.db,self.cmd(),run),'queued');args,kw=seen[0];self.assertEqual(args[args.index('--thread')+1],THREAD);self.assertNotIn('shell',kw);self.assertIn('$(touch',args[args.index('--message')+1]);self.assertFalse(any('approval' in x and x.startswith('--') for x in args));self.assertEqual(m.forward(self.db,self.cmd(),run),'queued');self.assertEqual(len(seen),1)
 def test_no_wrong_route_or_extra_fields(self):
  for c in [self.cmd(route='DEADBEEF'),self.cmd(id='--help'),dict(self.cmd(),command='shell'),self.cmd(body='\x00')]:self.assertEqual(m.forward(self.db,c,lambda *a,**k:self.fail('must not invoke CLI')),'rejected')
 def test_uncertain_is_not_replayed(self):
  def run(*a,**kw):raise subprocess.TimeoutExpired('codex',25)
  self.assertEqual(m.forward(self.db,self.cmd(),run),'uncertain');self.assertEqual(m.forward(self.db,self.cmd(),lambda *a,**kw:self.fail('must not replay')),'uncertain')
 def test_crash_checkpoint_is_not_replayed(self):
  self.db.execute("INSERT INTO inbox(id,state,route) VALUES(?,'executing',?)",(MID,self.code));self.db.commit();self.assertEqual(m.forward(self.db,self.cmd(),lambda *a,**kw:self.fail('must not replay')),'uncertain')
 def test_hook_stores_metadata_not_commands(self):
  e={'hook_event_name':'PermissionRequest','session_id':THREAD,'turn_id':'turn','cwd':'/private/Fixture Project','tool_name':'Bash','tool_input':{'command':'TOP SECRET'}};m.receive(e,self.db);body=self.db.execute('SELECT body FROM events').fetchone()[0];self.assertNotIn('TOP SECRET',body);self.assertNotIn('/private',body);e['hook_event_name']='PostToolUse';m.receive(e,self.db);self.assertEqual(self.db.execute('SELECT state FROM events').fetchone()[0],'resolved')
class ReplyTracking(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.db=m.connect(Path(self.tmp.name));self.code=m.register(self.db,THREAD,'/private/Fixture Project')
 def tearDown(self):self.db.close();self.tmp.cleanup()
 def event(self,name,**kw):return dict({'hook_event_name':name,'session_id':THREAD,'cwd':'/private/Fixture Project','turn_id':'phone-turn'},**kw)
 def test_prompt_and_reply_bound_without_boilerplate(self):
  c={'id':MID,'route':self.code,'body':'have codex start email notifications','lease':MID};seen=[]
  def run(args,**kw):seen.append(args);return subprocess.CompletedProcess(args,0,'','')
  self.assertEqual(m.forward(self.db,c,run),'queued');prompt=seen[0][seen[0].index('--message')+1];self.assertEqual(prompt,'start email notifications');self.assertNotIn('permission-policy',prompt)
  m.receive(self.event('UserPromptSubmit',prompt=prompt),self.db);m.receive(self.event('Stop',last_assistant_message='May I deploy and authorize mail? After approval I will send one test without starting a run.'),self.db)
  rows=self.db.execute("SELECT body FROM events WHERE kind='result'").fetchall();self.assertEqual(len(rows),1);payload=json.loads(rows[0][0]);self.assertEqual(payload['command'],MID);self.assertIn('May I deploy',payload['text']);m.receive(self.event('Stop',last_assistant_message='duplicate'),self.db);self.assertEqual(self.db.execute("SELECT count(*) FROM events WHERE kind='result'").fetchone()[0],1)
 def test_unrelated_turn_not_mirrored(self):
  m.receive(self.event('Stop',last_assistant_message='Unrelated private work completed.'),self.db);self.assertEqual(self.db.execute("SELECT count(*) FROM events WHERE kind='result'").fetchone()[0],0)
 def test_project_routing_words_are_not_part_of_the_instruction(self):
  self.assertEqual(m.clean_instruction('for dataforseo project tell codex yes'),'yes')
  self.assertEqual(m.clean_instruction('Tell Codex to start email notifications'),'start email notifications')
 def test_research_headings_and_quoted_examples_do_not_page_owner(self):
  for msg in ['# Can we model demand?\n\nWhat will revenue be?', '> Is this a sample?', '| Item | Why? |']:
   self.assertEqual(m.question_text(self.event('Stop',last_assistant_message=msg)),'')
  self.assertEqual(m.question_text(self.event('Stop',last_assistant_message='# Findings\n\nMay I deploy?')),'May I deploy?')
 def test_actual_questions_only(self):
  m.receive(self.event('Stop',last_assistant_message='Private background.\n\nMay I deploy? It will send one test.'),self.db)
  row=json.loads(self.db.execute("SELECT body FROM events WHERE kind='question'").fetchone()[0])
  self.assertEqual(row['text'],'May I deploy? It will send one test.')
  self.assertNotIn('Private background',str(row))
  event=self.event('PostToolUse',tool_name='request_user_input_async',tool_input={'questions':[{'title':'Which day?', 'options':['Monday','Friday']}],'command':'PRIVATE'})
  m.receive(event,self.db)
  text=json.loads(self.db.execute("SELECT body FROM events ORDER BY rowid DESC LIMIT 1").fetchone()[0])['text']
  self.assertIn('Which day?',text);self.assertIn('Friday',text);self.assertNotIn('PRIVATE',text)
  question='Should I use https://example.invalid/run?mode=preview for this test?'
  self.assertEqual(m.question_text(self.event('Stop',last_assistant_message=question)),question)
  self.assertEqual('',m.question_text(self.event('Stop',last_assistant_message='Use token=secretvalue?')))
 def test_matching_prompt_in_another_project_cannot_capture_reply(self):
  self.db.execute("INSERT INTO inbox(id,state,route,prompt_hash) VALUES(?,'queued',?,?)",(MID,self.code,m.digest('yes')))
  m.receive(self.event('UserPromptSubmit',session_id=MID,prompt='yes'),self.db)
  self.assertIsNone(self.db.execute('SELECT turn_id FROM inbox').fetchone()[0])
 def test_relay_preserves_content_except_card_digits_and_transport_limits(self):
  self.assertIn('sk-',m.safe_response('API key: sk-abcdefghijklmnopqrstuv'));self.assertNotIn('1234567890123456',m.safe_response('Card 1234567890123456'));self.assertLess(len(m.safe_response('漢'*6000).encode()),5100)
 def test_explicit_action_without_punctuation_and_quoted_copy(self):
  for msg in ['Example: Would you like a preview?', 'The title is “Should I upload?”', 'What is retention? It measures viewing time.', 'FAQ: Do you want more?']:
   self.assertEqual(m.question_text(self.event('Stop',last_assistant_message=msg)),'')
  self.assertTrue(m.question_text(self.event('Stop',last_assistant_message='Please confirm the upload destination.')))
 def test_native_box_without_question_mark(self):
  event=self.event('PostToolUse',tool_name='mcp__message_user__ask_user',tool_input={'questions':[{'title':'Choose a size','options':['Small','Large']}]})
  m.receive(event,self.db);m.receive(event,self.db)
  rows=self.db.execute("select body from events").fetchall()
  self.assertEqual(len(rows),1);self.assertIn('2. Large',json.loads(rows[0][0])['text'])
 def test_missing_hook_recovered_once_and_only_visible_status(self):
  from datetime import datetime,timezone
  root=Path(self.tmp.name);p=root/'sessions'/'test.jsonl';p.parent.mkdir()
  ts=datetime.now(timezone.utc)
  def item(**kw):return json.dumps({'type':'response_item','timestamp':ts.isoformat(),'payload':kw})+'\n'
  p.write_text(item(type='message',role='assistant',phase='commentary',content=[{'type':'output_text','text':'Rendering the video.'}])+item(type='function_call',name='request_user_input_async',call_id='fixture',arguments=json.dumps({'questions':[{'title':'Pick a title'}]}))+item(type='function_call_output',output='Do not relay'))
  for _ in range(2):m.recover_questions(self.db,root,THREAD,'/private/Fixture Project',p,ts.timestamp()+6)
  self.assertEqual(self.db.execute("select count(*) from events").fetchone()[0],1)
  self.assertIn('Rendering the video.',m.status_excerpt(root,p))
  self.assertNotIn('Do not relay',m.status_excerpt(root,p))
 def test_broken_registration_does_not_block_poll_or_question(self):
  from unittest.mock import patch
  root=Path(self.tmp.name);(root/'config.json').write_text('{"enabled":true}')
  m.receive(self.event('Stop',last_assistant_message='Which option do you prefer?'),self.db)
  self.db.execute("update events set due=due-10");self.db.commit()
  seen=[]
  def rpc(_,e):
   seen.append(e.get('kind',e['op']))
   if e.get('kind')=='register':raise RuntimeError('full')
   return {'accepted':True}
  with patch.object(m,'rpc',rpc),patch.object(m,'desktop_catalog',lambda _: {THREAD:('/private/Fixture Project','Edit',1,'/unused')}):
   m.drain(root)
  self.assertEqual(seen,['question','poll','register'])
if __name__=='__main__':unittest.main()

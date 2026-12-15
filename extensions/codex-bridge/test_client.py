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
  self.assertIn('secretvalue',m.question_text(self.event('Stop',last_assistant_message='Use token=secretvalue?')))
 def test_matching_prompt_in_another_project_cannot_capture_reply(self):
  self.db.execute("INSERT INTO inbox(id,state,route,prompt_hash) VALUES(?,'queued',?,?)",(MID,self.code,m.digest('yes')))
  m.receive(self.event('UserPromptSubmit',session_id=MID,prompt='yes'),self.db)
  self.assertIsNone(self.db.execute('SELECT turn_id FROM inbox').fetchone()[0])
 def test_relay_preserves_content_except_card_digits_and_transport_limits(self):
  self.assertIn('sk-',m.safe_response('API key: sk-abcdefghijklmnopqrstuv'));self.assertNotIn('1234567890123456',m.safe_response('Card 1234567890123456'));self.assertLess(len(m.safe_response('漢'*6000).encode()),5100)
if __name__=='__main__':unittest.main()

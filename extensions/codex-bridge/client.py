#!/usr/bin/python3
"""Explicit, owner-authenticated SMS-to-Codex queue bridge. No approval RPCs."""
import hashlib,json,os,re,sqlite3,subprocess,sys,time
from pathlib import Path
BASE=Path(__file__).resolve().parent
CLI='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
def digest(value):return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def connect(base=BASE):
 db=sqlite3.connect(base/'queue.sqlite',timeout=3)
 db.executescript("CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,thread TEXT,turn TEXT,kind TEXT,body TEXT,due REAL,state TEXT DEFAULT 'queued',attempts INTEGER DEFAULT 0); CREATE TABLE IF NOT EXISTS routes(code TEXT PRIMARY KEY,thread_id TEXT UNIQUE,cwd TEXT,project TEXT,updated REAL,sent REAL DEFAULT 0); CREATE TABLE IF NOT EXISTS inbox(id TEXT PRIMARY KEY,state TEXT,route TEXT);")
 os.chmod(base/'queue.sqlite',0o600)
 for name in ['prompt_hash','turn_id','response_id']:
  if name not in [r[1] for r in db.execute('PRAGMA table_info(inbox)')]:db.execute('ALTER TABLE inbox ADD COLUMN '+name+' TEXT')
 db.commit();return db
UUID=re.compile(r'^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$')
def register(db,thread,cwd):
 if not isinstance(thread,str) or not UUID.fullmatch(thread) or not isinstance(cwd,str) or not Path(cwd).is_absolute():return None
 code=digest(thread)[:8].upper();project=''.join(c for c in Path(cwd).name if c.isalnum() or c in ' ._-')[:80].strip() or 'Codex'
 old=db.execute('SELECT thread_id FROM routes WHERE code=?',(code,)).fetchone()
 if old and old[0]!=thread:raise ValueError('route_collision')
 db.execute('INSERT INTO routes(code,thread_id,cwd,project,updated) VALUES(?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET updated=excluded.updated',(code,thread,cwd,project,time.time()));db.commit();return code

def clean_instruction(text):
 text=re.sub(r"^(?:for|in)\s+.{1,200}?\s+(?:project|chat)\s*[, :]?\s+(?=(?:tell|ask|have|instruct|message)\s+codex\b)",'',text.strip(),flags=re.I)
 return re.sub(r"^(?:(?:please|can you|could you)\s+)?(?:tell|ask|have|instruct|message)\s+codex(?:\s+to)?\s+",'',text.strip(),flags=re.I).strip()
def safe_response(text):
 text=str(text).strip()
 text=re.sub(r'\b(?:\d[ -]?){12,18}\d\b','[number omitted]',text)
 text=re.sub(r'\b(?:ending(?: in)?|last (?:four|4)(?: digits)?)\s*[:#-]?\s*\d{4}\b','[card digits omitted]',text,flags=re.I)
 text=re.sub(r'\*\*(.*?)\*\*',r'\1',text,flags=re.S)
 if len(text.encode('utf-8'))>5000:text=text.encode('utf-8')[:4800].decode('utf-8',errors='ignore').rsplit(' ',1)[0]+'\n\nThe rest is in the Codex chat.'
 return text

def question_text(e):
 # Never include shell commands, tool responses or unrelated paragraphs.
 if e.get('hook_event_name')=='Stop':
  source=str(e.get('last_assistant_message') or '')
  source=re.sub(r'(?ms)^\s*\x60{3}.*?^\s*\x60{3}[^\n]*','',source)
  source=re.sub(r'(?m)^\s*[>|].*$','',source)
  source=re.sub(r'(?i)(?:example|sample|hypothetical|research questions?|suggested wording)\s*:[^\n]*','',source)
  source=re.sub(r'“[^”]*\?[^”]*”|"[^"\n]*\?[^"\n]*"','',source)
  parts=re.split(r'\n\s*\n',source)
  report=any(re.match(r'^#{1,6}\s',p.strip()) for p in parts)
  selected=[]
  for p in parts:
   if re.match(r'^\s*(?:#{1,6} |[-*] |\d+[.)] )',p) and not re.search(r'(?i)\b(?:may i|should i|can i|do you|would you|your approval|which option)\b',p):continue
   p=re.sub(r'(?m)^#{1,6} +','',p).strip()
   if '?' not in re.sub(r'https?://\S+','',p) or re.match(r'^\s*[>|]',p):continue
   if report and not re.search(r'(?i)\b(?:you|your|may i|can i|should i|shall i|which (?:one|option)|permission|approve)\b',p):continue
   selected.append(p)
 else:
  data=e.get('tool_input') or {}
  if isinstance(data,str):
   try:data=json.loads(data)
   except ValueError:return ''
  items=data.get('questions',[]) if isinstance(data,dict) else []
  selected=[]
  for item in items if isinstance(items,list) else []:
   if not isinstance(item,dict):continue
   title=item.get('question') or item.get('title')
   if not isinstance(title,str):continue
   options=[o.get('label') if isinstance(o,dict) else o for o in item.get('options') or []]
   selected.append(title+' '.join(['']+[o for o in options if isinstance(o,str)]))
 text='\n\n'.join(selected).strip()
 if not text:return ''
 return safe_response(re.sub(r'(?i)\b(?:card|visa|amex|mastercard|discover|chase|capital one|wells fargo)\s*[#*.-]*\d{4}\b','[card]',text))

def receive(e,db):
 event=e.get('hook_event_name');thread=e.get('session_id');route=register(db,thread,e.get('cwd'));now=time.time()
 if not route:return
 turn=str(e.get('turn_id',''));tool=str(e.get('tool_name',''));key=digest([thread,turn,tool,e.get('tool_input')]);kind=None
 if event=='UserPromptSubmit':
  prompt=e.get('prompt')
  if isinstance(prompt,str):
   row=db.execute("SELECT id FROM inbox WHERE route=? AND prompt_hash=? AND turn_id IS NULL AND state IN ('executing','queued') ORDER BY rowid LIMIT 1",(route,digest(prompt))).fetchone()
   if row:db.execute('UPDATE inbox SET turn_id=? WHERE id=?',(turn,row[0]));db.commit()
  return
 if event=='Stop' and not e.get('stop_hook_active'):
  row=db.execute("SELECT id,response_id FROM inbox WHERE route=? AND turn_id=? AND state IN ('executing','queued') ORDER BY rowid DESC LIMIT 1",(route,turn)).fetchone()
  if row:
   text=safe_response(e.get('last_assistant_message') or '')
   if text and not row[1]:
    db.execute("UPDATE events SET state='resolved' WHERE thread=? AND turn=? AND kind='question' AND state='queued'",(route,turn))
    result_id=digest([row[0],turn,'response']);project=db.execute('SELECT project FROM routes WHERE code=?',(route,)).fetchone()[0]
    body={'op':'event','id':result_id,'route':route,'project':project,'kind':'result','command':row[0],'text':text,'createdAt':now}
    db.execute('INSERT OR IGNORE INTO events(id,thread,turn,kind,body,due) VALUES(?,?,?,?,?,?)',(result_id,route,turn,'result',json.dumps(body,ensure_ascii=False),now+2));db.execute('UPDATE inbox SET response_id=? WHERE id=?',(result_id,row[0]));db.commit()
   return
 if event=='PostToolUse':
  db.execute("UPDATE events SET state='resolved' WHERE id=? AND state='queued'",(key,))
  if 'request_user_input' in tool.lower() and not (isinstance(e.get('tool_response'),dict) and (e['tool_response'].get('isError') or e['tool_response'].get('accepted') is False)):kind='question';key=digest([key,'question'])
 elif event=='PermissionRequest':kind='approval'
 elif event=='Stop' and not e.get('stop_hook_active'):
  db.execute("UPDATE events SET state='resolved' WHERE thread=? AND turn=? AND kind='approval' AND state='queued'",(route,turn))
  if '?' in str(e.get('last_assistant_message','')) and not db.execute("SELECT 1 FROM events WHERE thread=? AND turn=? AND kind='question'",(route,turn)).fetchone():kind='question';key=digest([thread,turn,'question'])
 if kind:
  project=db.execute('SELECT project FROM routes WHERE code=?',(route,)).fetchone()[0];body={'op':'event','id':key,'route':route,'project':project,'kind':kind,'createdAt':now}
  if kind=='question':
   body['text']=question_text(e)
   if not body['text']:db.commit();return
  db.execute('INSERT OR IGNORE INTO events(id,thread,turn,kind,body,due) VALUES(?,?,?,?,?,?)',(key,route,turn,kind,json.dumps(body),now+(12 if kind=='approval' else 2)))
 db.execute('DELETE FROM events WHERE due<?',(now-7*86400,));db.commit()
def rpc(cfg,payload):
 if not re.fullmatch(r'lucius-notify@[A-Za-z0-9.-]+',str(cfg.get('host',''))) or Path(str(cfg.get('key',''))).resolve()!=(BASE/'notification-key').resolve():raise RuntimeError('unsafe_bridge_identity')
 key_stat=Path(cfg['key']).stat()
 if Path(cfg['key']).is_symlink() or key_stat.st_uid!=os.getuid() or key_stat.st_mode&0o077:raise RuntimeError('unsafe_bridge_key_permissions')
 args=['/usr/bin/ssh','-T','-i',cfg['key'],'-o','IdentitiesOnly=yes','-o','UserKnownHostsFile="'+cfg['knownHosts']+'"','-o','BatchMode=yes','-o','ConnectTimeout=5','-o','StrictHostKeyChecking=yes',cfg['host']]
 r=subprocess.run(args,input=json.dumps(payload,ensure_ascii=False),capture_output=True,text=True,timeout=15)
 if r.returncode:raise RuntimeError('bridge_transport_unavailable')
 out=json.loads(r.stdout)
 if not out.get('accepted'):raise RuntimeError('bridge_request_rejected')
 return out

def forward(db,c,runner=subprocess.run):
 if not isinstance(c,dict) or set(c)!={'id','route','body','lease'} or not UUID.fullmatch(str(c['id'])) or not re.fullmatch('[A-F0-9]{8}',str(c['route'])) or not isinstance(c['body'],str) or not 1<=len(c['body'])<=4000 or '\x00' in c['body']:return 'rejected'
 route=db.execute('SELECT thread_id,cwd FROM routes WHERE code=?',(c['route'],)).fetchone()
 if not route or not UUID.fullmatch(route[0]):return 'rejected'
 db.execute('BEGIN IMMEDIATE');old=db.execute('SELECT state FROM inbox WHERE id=?',(c['id'],)).fetchone()
 if old:db.commit();return 'uncertain' if old[0] in ('executing','uncertain') else old[0]
 db.execute("INSERT INTO inbox(id,state,route) VALUES(?,'executing',?)",(c['id'],c['route']));db.commit()
 # Never invoke a shell, pass permission overrides or replay uncertain executions.
 prompt=clean_instruction(c['body'])
 db.execute('UPDATE inbox SET prompt_hash=? WHERE id=?',(digest(prompt),c['id']));db.commit()
 try:r=runner([CLI,'queue','--thread',route[0],'--message',prompt,'--resume'],capture_output=True,text=True,timeout=25);result='queued' if r.returncode==0 else 'uncertain'
 except Exception:result='uncertain'
 db.execute('UPDATE inbox SET state=? WHERE id=?',(result,c['id']));db.commit();return result

def drain(base=BASE):
 cfg=json.loads((base/'config.json').read_text())
 if cfg.get('enabled') is not True:return
 db=connect(base)
 try:
  now=time.time()
  for route,project in db.execute('SELECT code,project FROM routes WHERE sent<? ORDER BY sent,updated DESC LIMIT 3',(now-3600,)).fetchall():
   rpc(cfg,{'op':'event','id':digest([route,int(now//3600)]),'route':route,'project':project,'kind':'register','createdAt':now});db.execute('UPDATE routes SET sent=? WHERE code=?',(now,route));db.commit()
  db.execute("UPDATE events SET state='queued' WHERE state='sending' AND due<?",(now-90,));db.execute("UPDATE events SET state='expired' WHERE state='queued' AND due<?",(now-900,));db.commit()
  for key,body in db.execute("SELECT id,body FROM events WHERE state='queued' AND due<=? AND attempts<20 ORDER BY due LIMIT 3",(now,)).fetchall():
   db.execute('BEGIN IMMEDIATE');claimed=db.execute("UPDATE events SET state='sending',attempts=attempts+1 WHERE id=? AND state='queued'",(key,)).rowcount;db.commit()
   if not claimed:continue
   try:rpc(cfg,json.loads(body));state='sent'
   except Exception:state='queued'
   db.execute('UPDATE events SET state=?,due=? WHERE id=?',(state,time.time()+30,key));db.commit()
  for c in rpc(cfg,{'op':'poll'}).get('commands',[]):
   result=forward(db,c);rpc(cfg,{'op':'ack','id':c['id'],'lease':c['lease'],'result':result})
 finally:db.close()

def main():
 os.umask(0o077)
 if '--drain' in sys.argv:drain();return
 raw=sys.stdin.buffer.read(1024*1024+1)
 if len(raw)>1024*1024:return
 e=json.loads(raw);db=connect()
 try:receive(e,db)
 finally:db.close()
 if e.get('hook_event_name')=='Stop':print('{}')
if __name__=='__main__':
 try:main()
 except Exception:pass

#!/usr/bin/python3
"""Forced-command gateway: no shell, no arbitrary SQL, no financial record reads."""
import sys,json,subprocess,os
try:
 raw=sys.stdin.buffer.read(8193)
 if len(raw)>8192:raise ValueError('too_large')
 e=json.loads(raw)
 if not isinstance(e,dict) or e.get('op') not in ('event','poll','ack'):raise ValueError('invalid_operation')
 if '\x00' in raw.decode():raise ValueError('nul')
 r=subprocess.run(['/usr/bin/psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','request='+json.dumps(e),'--dbname=lucius'],input="SELECT codex_bridge.exchange(:'request'::jsonb);\n",text=True,capture_output=True,timeout=10,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'})
 if r.returncode:raise ValueError('request_rejected')
 out=json.loads(r.stdout);print(json.dumps(out))
except Exception:
 print(json.dumps({'accepted':False,'error':'request_rejected'}));sys.exit(1)

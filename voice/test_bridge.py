import unittest, tempfile, pathlib, subprocess, os, json

class BridgeTest(unittest.TestCase):
    def test_two_way_ipc_and_clean_end_without_network(self):
        with tempfile.TemporaryDirectory() as temp:
            pathlib.Path(temp, 'voice_agent.py').write_text('''
class CallSession:
    connected=True
    disconnected=False
    def start_lib(self): pass
    def place_call(self,answer_timeout): return True
    def speak_interruptible(self,text,max_wait): return {'user':'Synthetic answer','ended':False}
    def speak(self,text): pass
    def shutdown(self): pass
''')
            commands = '\n'.join(json.dumps(x) for x in [
                {'action':'speak','id':'one','text':'Synthetic question','listen':True},
                {'action':'speak','id':'two','text':'Synthetic acknowledgement','listen':False},
                {'action':'end'},
            ])+'\n'
            env={**os.environ,'LUCIUS_VOICE_BOOTSTRAPPED':'1','PYTHONPATH':temp}
            result=subprocess.run(['python3',str(pathlib.Path(__file__).with_name('bridge.py'))],input=commands,text=True,capture_output=True,env=env,timeout=5)
            self.assertEqual(result.returncode,0)
            events=[json.loads(line[7:]) for line in result.stdout.splitlines() if line.startswith('LUCIUS:')]
            self.assertEqual([e['event'] for e in events],['dialing','connected','spoke','heard','spoke','ended'])
            self.assertEqual(events[3]['text'],'Synthetic answer')

if __name__=='__main__': unittest.main()

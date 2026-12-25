import unittest, tempfile, pathlib, subprocess, os, json

class BridgeTest(unittest.TestCase):
    def test_hangup_while_waiting_for_a_parent_command_notifies_and_exits(self):
        with tempfile.TemporaryDirectory() as temp:
            pathlib.Path(temp,'piper.py').write_text('class PiperVoice:pass\nclass SynthesisConfig:pass\n')
            pathlib.Path(temp,'voice_agent.py').write_text('''
import threading
def _transcribe_stream(path):return ''
class CallSession:
    connected=True
    disconnected=False
    def start_lib(self):pass
    def place_call(self,answer_timeout):
        threading.Timer(.05,self.remote_hangup).start()
        return True
    def remote_hangup(self):self.connected=False;self.disconnected=True
    def shutdown(self):pass
''')
            env={**os.environ,'LUCIUS_VOICE_BOOTSTRAPPED':'1','LUCIUS_AUDIO_CHECK':'0','LUCIUS_VOICE_WARMUP':'[]','PYTHONPATH':temp}
            process=subprocess.Popen(['python3',str(pathlib.Path(__file__).with_name('bridge.py'))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env=env)
            try:
                self.assertEqual(process.wait(timeout=3),0)
                events=[json.loads(line[7:]) for line in process.stdout.read().splitlines() if line.startswith('LUCIUS:')]
                self.assertEqual(events[-1],{'event':'ended','reason':'disconnected'})
            finally:
                if process.poll() is None:process.kill();process.wait()
                process.stdin.close();process.stdout.close();process.stderr.close()

    def test_two_way_ipc_and_clean_end_without_network(self):
        with tempfile.TemporaryDirectory() as temp:
            pathlib.Path(temp,'piper.py').write_text('class PiperVoice:\n @classmethod\n def load(cls,*a):return cls()\n def synthesize_wav(self,text,w,**kw):w.setnchannels(1);w.setsampwidth(2);w.setframerate(22050);w.writeframes(bytes(100))\nclass SynthesisConfig:\n def __init__(self,**kw):pass\n')
            pathlib.Path(temp, 'voice_agent.py').write_text('''
def _transcribe_stream(path): return ''
class CallSession:
    connected=True
    disconnected=False
    def start_lib(self): pass
    def place_call(self,answer_timeout): return True
    half_duplex=False
    listens=0
    def speak_interruptible(self,text,listen_after,max_wait):
        assert not listen_after
        return {'spoken':text,'ended':False}
    def speak(self,text): pass
    def listen(self,max_sec):
        self.listens+=1
        return 'Synthetic answer' if self.listens==1 else 'Synthetic continuation'
    def shutdown(self): pass
''')
            commands = '\n'.join(json.dumps(x) for x in [
                {'action':'speak','id':'one','text':'Synthetic question','listen':True},
                {'action':'speak','id':'two','text':'Synthetic acknowledgement','listen':False},
                {'action':'listen'},
                {'action':'end'},
            ])+'\n'
            env={**os.environ,'LUCIUS_VOICE_BOOTSTRAPPED':'1','LUCIUS_AUDIO_CHECK':'0','VOICE_PIPER_MODEL':'synthetic','PYTHONPATH':temp}
            result=subprocess.run(['python3',str(pathlib.Path(__file__).with_name('bridge.py'))],input=commands,text=True,capture_output=True,env=env,timeout=5)
            self.assertEqual(result.returncode,0)
            events=[json.loads(line[7:]) for line in result.stdout.splitlines() if line.startswith('LUCIUS:')]
            self.assertEqual([e['event'] for e in events],['dialing','connected','spoke','heard','spoke','heard','ended'])
            self.assertEqual(events[3]['text'],'Synthetic answer')
            self.assertEqual(events[5]['text'],'Synthetic continuation')

    def test_final_sip_failure_survives_a_closed_call_object(self):
        with tempfile.TemporaryDirectory() as temp:
            pathlib.Path(temp,'piper.py').write_text('class PiperVoice:\n @classmethod\n def load(cls,*a):return cls()\n def synthesize_wav(self,text,w,**kw):w.setnchannels(1);w.setsampwidth(2);w.setframerate(22050);w.writeframes(bytes(100))\nclass SynthesisConfig:\n def __init__(self,**kw):pass\n')
            pathlib.Path(temp,'voice_agent.py').write_text('''
def _transcribe_stream(path): return ''
class CallSession:
    last_status=486
    last_state=6
    call=None
    def start_lib(self): pass
    def place_call(self,answer_timeout): return False
    def shutdown(self): pass
''')
            env={**os.environ,'LUCIUS_VOICE_BOOTSTRAPPED':'1','LUCIUS_AUDIO_CHECK':'0','VOICE_PIPER_MODEL':'synthetic','PYTHONPATH':temp}
            result=subprocess.run(['python3',str(pathlib.Path(__file__).with_name('bridge.py'))],input='',text=True,capture_output=True,env=env,timeout=5)
            events=[json.loads(line[7:]) for line in result.stdout.splitlines() if line.startswith('LUCIUS:')]
            self.assertEqual(events[-1]['sipStatus'],486)
            self.assertEqual(events[-1]['sipState'],6)

if __name__=='__main__': unittest.main()

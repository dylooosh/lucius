"""Private line-based IPC. Never print credentials, transcripts, or SIP diagnostics."""
import sys, json, os, glob

def emit(event):
    print('LUCIUS:' + json.dumps(event), flush=True)

if not os.environ.get('LUCIUS_VOICE_BOOTSTRAPPED'):
    config = json.loads(sys.stdin.readline())
    root = '/var/lib/lucius/voice-build'
    pj = root + '/build/pjproject-2.17'
    env = os.environ.copy()
    env.update({
        'LUCIUS_VOICE_BOOTSTRAPPED': '1',
        'PYTHONPATH': glob.glob(pj + '/pjsip-apps/src/swig/python/build/lib.*')[0] + ':/opt/ringback',
        'LD_LIBRARY_PATH': ':'.join(pj + '/' + x + '/lib' for x in ['pjlib','pjlib-util','pjnath','pjmedia','pjsip','third_party']),
        'VOICE_SIP_ID': 'sip:' + config['username'] + '@sip.linphone.org',
        'VOICE_SIP_USER': config['username'], 'VOICE_SIP_PASS': config['password'],
        'VOICE_SIP_CALLEE': config['callee'], 'VOICE_SIP_PROXY': 'sip:sip.linphone.org;transport=tls',
        'VOICE_PUBLIC_IP': config['publicIp'], 'VOICE_TTS': 'piper',
        'VOICE_PIPER_BIN': root + '/venv/bin/piper',
        'VOICE_PIPER_MODEL': root + '/.piper-voices/en_US-norman-medium.onnx',
        'VOICE_NULL_AUDIO': '1', 'WHISPER_MODEL': root + '/.whisper-models/ggml-tiny.en.bin',
        'WHISPER_SERVER_MODEL': root + '/.whisper-models/ggml-tiny.en.bin',
        'VOICE_LOG_LEVEL': '0', 'VOICE_CONSOLE_LEVEL': '0',
        'VOICE_DISPLAY_NAME': 'Lucius',
        'PATH': root + '/.local/bin:' + root + '/venv/bin:' + env.get('PATH',''),
    })
    os.execve(sys.executable, [sys.executable, __file__], env)

import voice_agent
from lucius_diagnostics import call_metrics
session = voice_agent.CallSession()
phase='starting_media'
try:
    session.start_lib()
    phase='dialing'
    emit({'event':'dialing'})
    if not session.place_call(answer_timeout=60):
        status=None
        try:status=session.call.getInfo().lastStatusCode
        except Exception:pass
        emit({'event':'ended','reason':'unanswered','sipStatus':status,'phase':phase})
    else:
        codec={}
        try:
            info=session.call.getStreamInfo(0)
            codec={'codec':getattr(info,'codecName','unknown'),'codecClockRate':getattr(info,'codecClockRate',0)}
        except Exception:
            pass
        emit({'event':'connected',**codec})
        phase='connected'
        for line in sys.stdin:
            command = json.loads(line)
            if command['action'] == 'end' or not session.connected:
                break
            if command['action'] != 'speak' or len(command.get('text','')) > 5000:
                raise ValueError('invalid_command')
            if command.get('listen',False):
                turn = session.speak_interruptible(command['text'],max_wait=15)
                emit({'event':'spoke','id':command['id'],'ended':bool(turn.get('ended')),'interrupted':bool(turn.get('interrupted')),'media':call_metrics(getattr(session,'call',None))})
                emit({'event':'heard','text':turn.get('user',''),'ended':bool(turn.get('ended'))})
            else:
                session.speak(command['text'])
                emit({'event':'spoke','id':command['id'],'ended':session.disconnected,'interrupted':False,'media':call_metrics(getattr(session,'call',None))})
        emit({'event':'ended','reason':'finished'})
except Exception as error:
    emit({'event':'ended','reason':'voice_unavailable','errorType':type(error).__name__,'phase':phase})
finally:
    session.shutdown()

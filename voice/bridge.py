"""Private line-based IPC. Never print credentials, transcripts, or SIP diagnostics."""
import sys, json, os, glob, time, signal

def emit(event):
    print('LUCIUS:' + json.dumps(event), flush=True)

if not os.environ.get('LUCIUS_VOICE_BOOTSTRAPPED'):
    config = json.loads(sys.stdin.readline())
    root = '/opt/lucius-voice-build'
    from lucius_models import piper_model_path
    pj = root + '/build/pjproject-2.18'
    env = os.environ.copy()
    trace=config.get('assistantSpeechTrace')
    if trace:
        trace=os.path.realpath(trace)
        if not trace.startswith('/var/lib/lucius/voice-diagnostics/') or not os.path.isdir(trace):raise ValueError('invalid_assistant_speech_trace')
        env['LUCIUS_ASSISTANT_SPEECH_TRACE']=trace
    else:env.pop('LUCIUS_ASSISTANT_SPEECH_TRACE',None)
    env.update({
        'LUCIUS_VOICE_BOOTSTRAPPED': '1',
        'PYTHONPATH': glob.glob(pj + '/pjsip-apps/src/swig/python/build/lib.*')[0] + ':/opt/ringback',
        'LD_LIBRARY_PATH': ':'.join(pj + '/' + x + '/lib' for x in ['pjlib','pjlib-util','pjnath','pjmedia','pjsip','third_party']),
        'VOICE_SIP_ID': 'sip:' + config['username'] + '@sip.linphone.org',
        'VOICE_SIP_USER': config['username'], 'VOICE_SIP_PASS': config['password'],
        'VOICE_SIP_CALLEE': config['callee'], 'VOICE_SIP_PROXY': 'sip:sip.linphone.org;transport=tls',
        'VOICE_PUBLIC_IP': config['publicIp'], 'VOICE_TTS': 'piper', 'VOICE_NORMAN_PROFILE': 'original',
        'VOICE_PIPER_BIN': root + '/venv/bin/piper',
        'VOICE_PIPER_MODEL': piper_model_path(root,config.get('piperVoice','en_US-norman-medium')),
        'VOICE_NULL_AUDIO': '1', 'WHISPER_MODEL': root + '/.whisper-models/ggml-tiny.en.bin',
        'WHISPER_SERVER_MODEL': root + '/.whisper-models/ggml-tiny.en.bin',
        'VOICE_LOG_LEVEL': '0', 'VOICE_CONSOLE_LEVEL': '0',
        'VOICE_DISPLAY_NAME': 'Lucius',
        'VOICE_END_SILENCE': '1.0',
        'LUCIUS_VOICE_WARMUP':json.dumps(config.get('warmup',[])[:12]),
        'LUCIUS_AUDIO_CHECK': '1' if config.get('audioCheck') else '0',
        'LUCIUS_STREAM_SPEECH':'1' if config.get('streamSpeech') else '0',
        'PATH': root + '/.local/bin:' + root + '/venv/bin:' + env.get('PATH',''),
    })
    os.execve(sys.executable, [sys.executable, __file__], env)

import time
import voice_agent
from lucius_diagnostics import call_metrics

def peer_status(session):
    call=getattr(session,'call',None)
    peer=None
    try:
        state=call.getInfo().stateText
        peer=False if not call.isActive() or state=='DISCONNECTED' else True if state=='CONFIRMED' else None
    except Exception:
        pass
    return dict(peer=peer,rx=call_metrics(call).get('receivedPackets'))

from lucius_tts import prewarm,synthesis_metrics
from lucius_capture import capture_metrics
from lucius_stt import recognition_metrics,reset_recognition_metrics
from lucius_commands import command_lines
_transcribe=voice_agent._transcribe_stream
_stt_seconds=0
def timed_transcribe(path):
    global _stt_seconds
    started=time.monotonic()
    try:return _transcribe(path)
    finally:_stt_seconds=round(time.monotonic()-started,4)
voice_agent._transcribe_stream=timed_transcribe
session = voice_agent.CallSession()
phase='starting_media'
def terminate_call(signum,frame):
    raise SystemExit(0)
signal.signal(signal.SIGTERM,terminate_call)
try:
    warmup=json.loads(os.environ.get('LUCIUS_VOICE_WARMUP','[]'))
    if not isinstance(warmup,list) or any(not isinstance(t,str) or len(t)>2000 for t in warmup):raise ValueError('invalid_voice_warmup')
    prewarm(["Hey, it's Lucius. How do I sound now?",'Thanks for checking that with me.'] if os.environ.get('LUCIUS_AUDIO_CHECK')=='1' else warmup)
    session.start_lib()
    phase='dialing'
    emit({'event':'dialing'})
    if not session.place_call(answer_timeout=60):
        status=getattr(session,'last_status',None)
        try:
            if status is None:status=session.call.getInfo().lastStatusCode
        except Exception:pass
        emit({'event':'ended','reason':'unanswered','sipStatus':status,'sipState':getattr(session,'last_state',None),'phase':phase})
    else:
        codec={}
        try:
            info=session.call.getStreamInfo(0)
            codec={'codec':getattr(info,'codecName','unknown'),'codecClockRate':getattr(info,'codecClockRate',0)}
        except Exception:
            pass
        emit({'event':'connected',**codec})
        phase='connected'
        for line in command_lines(sys.stdin.fileno(),lambda:session.disconnected):
            command = json.loads(line)
            if command['action'] == 'end' or not session.connected:
                break
            if command['action'] == 'listen':
                reset_recognition_metrics()
                text=session.listen(max_sec=15)
                emit({**peer_status(session),'event':'heard','text':text,'ended':session.disconnected,'recognitionStatus':recognition_metrics().get('status','silence')})
                continue
            if command['action'] != 'speak' or len(command.get('text','')) > 5000:
                raise ValueError('invalid_command')
            if command.get('listen',False):
                reset_recognition_metrics()
                turn = session.speak_interruptible(command['text'],listen_after=False,max_wait=15)
                if not turn.get('ok',True) or not (turn.get('spoken') or turn.get('interrupted')):
                    turn['ended']=True
                emit({'event':'spoke','id':command['id'],'ended':bool(turn.get('ended')),'interrupted':bool(turn.get('interrupted')),'media':call_metrics(getattr(session,'call',None)),'timing':{**synthesis_metrics(),**capture_metrics(),**recognition_metrics(),'sttSeconds':_stt_seconds}})
                if not turn.get('ended'):
                    if session.half_duplex and not turn.get('interrupted'):
                        time.sleep(voice_agent.POST_SPEAK_DRAIN)
                    turn['user']=session.listen(max_sec=15)
                    turn['ended']=session.disconnected
                emit({**peer_status(session),'event':'heard','text':turn.get('user',''),'ended':bool(turn.get('ended')),'recognitionStatus':recognition_metrics().get('status','silence')})
            else:
                session.speak(command['text'])
                emit({'event':'spoke','id':command['id'],'ended':session.disconnected,'interrupted':False,'media':call_metrics(getattr(session,'call',None)),'timing':synthesis_metrics()})
        emit({'event':'ended','reason':'disconnected' if session.disconnected else 'finished'})
except Exception as error:
    emit({'event':'ended','reason':'voice_unavailable','errorType':type(error).__name__,'phase':phase})
finally:
    session.shutdown()

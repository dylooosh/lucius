import io,os,tempfile,wave,threading,time
from functools import lru_cache
from piper import PiperVoice,SynthesisConfig
_voice=None
_lock=threading.Lock()
_last={}
def _load_voice():
 model=os.environ['VOICE_PIPER_MODEL'];voice=PiperVoice.load(model)
 if hasattr(voice,'session'):
  import onnxruntime
  options=onnxruntime.SessionOptions();options.intra_op_num_threads=1;options.inter_op_num_threads=1
  options.add_session_config_entry('session.intra_op.allow_spinning','0')
  options.add_session_config_entry('session.inter_op.allow_spinning','0')
  voice.session=onnxruntime.InferenceSession(model,sess_options=options,providers=['CPUExecutionProvider'])
 return voice
@lru_cache(maxsize=16)
def _synthesize(text,profile):
 global _voice
 with _lock:
  if _voice is None:_voice=_load_voice()
  config=SynthesisConfig(length_scale=1.03,noise_scale=0.72,noise_w_scale=0.9,volume=0.85) if profile=='measured' else SynthesisConfig()
  buffer=io.BytesIO()
  with wave.open(buffer,'wb') as output:_voice.synthesize_wav(text,output,syn_config=config)
  return buffer.getvalue()
def prewarm(texts):
 profile=os.environ.get('VOICE_NORMAN_PROFILE','original')
 for text in texts[:16]:_synthesize(text,profile)
def synthesis_metrics():
 return dict(_last)
def tts_to_wav(text):
 global _last
 started=time.monotonic();hits=_synthesize.cache_info().hits
 audio=_synthesize(text,os.environ.get('VOICE_NORMAN_PROFILE','original'))
 _last={'ttsSeconds':round(time.monotonic()-started,4),'cached':_synthesize.cache_info().hits>hits}
 fd,path=tempfile.mkstemp(suffix='.wav')
 try:
  with os.fdopen(fd,'wb') as output:output.write(audio)
  return path
 except Exception:
  os.unlink(path);raise

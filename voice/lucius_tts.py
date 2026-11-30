import io,os,tempfile,wave,threading,time
from collections import OrderedDict
from dataclasses import dataclass
from piper import PiperVoice,SynthesisConfig
_voice=None
_lock=threading.Lock()
_last={}
_trace_index=0
_cache=OrderedDict()
_trace_lock=threading.Lock()
@dataclass(frozen=True)
class SpeechChunk:
 pcm:bytes
 rate:int
 work_units:int=1
 next_work_units:int=0
 cached:bool=False
def _load_voice():
 model=os.environ['VOICE_PIPER_MODEL'];voice=PiperVoice.load(model)
 if hasattr(voice,'session'):
  import onnxruntime
  options=onnxruntime.SessionOptions();options.intra_op_num_threads=2;options.inter_op_num_threads=1
  options.add_session_config_entry('session.intra_op.allow_spinning','0')
  options.add_session_config_entry('session.inter_op.allow_spinning','0')
  voice.session=onnxruntime.InferenceSession(model,sess_options=options,providers=['CPUExecutionProvider'])
 return voice
def synthesis_chunks(text,cancelled=None):
 """Yield the original Piper sentence PCM, without splitting or changing words."""
 global _voice
 profile=os.environ.get('VOICE_NORMAN_PROFILE','original');key=(text,profile)
 with _lock:
  if key in _cache:
   chunks=_cache.pop(key);_cache[key]=chunks
   for chunk in chunks:
    if cancelled and cancelled.is_set():return
    yield SpeechChunk(chunk.pcm,chunk.rate,chunk.work_units,chunk.next_work_units,True)
   return
  if _voice is None:_voice=_load_voice()
  config=SynthesisConfig(length_scale=1.03,noise_scale=0.72,noise_w_scale=0.9,volume=0.85) if profile=='measured' else SynthesisConfig()
  units=[len(p) for p in _voice.phonemize(text) if p];chunks=[];rate=None
  for index,audio in enumerate(_voice.synthesize(text,syn_config=config)):
   if cancelled and cancelled.is_set():return
   if audio.sample_width!=2 or audio.sample_channels!=1:raise ValueError('unsupported_synthesis_pcm')
   if rate is not None and rate!=audio.sample_rate:raise ValueError('synthesis_rate_changed')
   rate=audio.sample_rate
   chunk=SpeechChunk(audio.audio_int16_bytes,rate,units[index] if index<len(units) else 1,units[index+1] if index+1<len(units) else 0)
   chunks.append(chunk);yield chunk
  if not chunks:raise ValueError('empty_synthesis')
  if not(cancelled and cancelled.is_set()):
   _cache[key]=tuple(chunks)
   while len(_cache)>16:_cache.popitem(last=False)
def wave_bytes(chunks):
 if not chunks:raise ValueError('empty_synthesis')
 output=io.BytesIO()
 with wave.open(output,'wb') as audio:
  audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(chunks[0].rate)
  for chunk in chunks:audio.writeframes(chunk.pcm)
 return output.getvalue()
def prewarm(texts):
 for text in texts[:16]:tuple(synthesis_chunks(text))
def synthesis_metrics():
 return dict(_last)
def publish_metrics(metrics,chunks):
 global _last,_trace_index
 result=dict(metrics);trace=os.environ.get('LUCIUS_ASSISTANT_SPEECH_TRACE')
 if trace and chunks:
  with _trace_lock:
   _trace_index+=1;saved=os.path.join(trace,'speech-%04d.wav'%_trace_index)
   with open(os.open(saved,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as output:output.write(wave_bytes(chunks))
   result['assistantClipIndex']=_trace_index
 _last=result
def tts_to_wav(text):
 started=time.monotonic();chunks=tuple(synthesis_chunks(text));audio=wave_bytes(chunks)
 publish_metrics({'ttsSeconds':round(time.monotonic()-started,4),'cached':all(c.cached for c in chunks)},chunks)
 fd,path=tempfile.mkstemp(suffix='.wav')
 try:
  with os.fdopen(fd,'wb') as output:output.write(audio)
  return path
 except Exception:
  os.unlink(path);raise

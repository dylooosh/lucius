import os,tempfile,wave,threading
from piper import PiperVoice,SynthesisConfig
_voice=None
_lock=threading.Lock()
def tts_to_wav(text):
 global _voice
 with _lock:
  if _voice is None:_voice=PiperVoice.load(os.environ['VOICE_PIPER_MODEL'])
  fd,out=tempfile.mkstemp(suffix='.wav');os.close(fd)
  try:
   profile=os.environ.get('VOICE_NORMAN_PROFILE','original')
   config=SynthesisConfig(length_scale=1.03,noise_scale=0.72,noise_w_scale=0.9,volume=0.85) if profile=='measured' else SynthesisConfig()
   # Keep Norman's native 22,050 Hz samples. PJSIP resamples for the negotiated call.
   with wave.open(out,'wb') as w:_voice.synthesize_wav(text,w,syn_config=config)
   return out
  except:
   os.unlink(out);raise

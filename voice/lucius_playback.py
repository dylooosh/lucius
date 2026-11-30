"""Continuous native-rate playback of validated speech, with background synthesis."""
import gc,os,tempfile,time
import pjsua2 as pj
from lucius_stream import SpeechStream
from lucius_tts import publish_metrics

class PcmPort(pj.AudioMediaPort):
 def __init__(self,stream):
  super().__init__();self.stream=stream
  fmt=pj.MediaFormatAudio();fmt.init(pj.PJMEDIA_FORMAT_PCM,stream.rate,1,20000,16)
  self.createPort('lucius-speech',fmt)
 def onFrameRequested(self,frame):
  try:
   data=self.stream.read(frame.size)
   frame.type=pj.PJMEDIA_FRAME_TYPE_AUDIO;frame.buf.assign_from_bytes(data)
  except Exception as error:
   with self.stream.condition:self.stream.error=error
   frame.type=pj.PJMEDIA_FRAME_TYPE_NONE;frame.buf.clear();frame.size=0

def play_reply(session,text,*,engine,listen_after=False,interactive=False,max_wait=15):
 session._reg()
 result={'ok':True,'ended':session.disconnected,'interrupted':False,'spoken':'','unsaid':text,'user':''}
 if not(session.connected and session.aud):return result
 stream=SpeechStream(text);port=None;det=None;det_path=None;interrupted=False;error=None
 try:
  if not stream.wait_ready(lambda:session.disconnected):
   result['ended']=True;return result
  if interactive and not session.half_duplex:
   fd,det_path=tempfile.mkstemp(suffix='.wav');os.close(fd)
   det=pj.AudioMediaRecorder();det.createRecorder(det_path);session.aud.startTransmit(det)
  port=PcmPort(stream);port.startTransmit(session.aud);start=time.monotonic();barge=None
  while not session.disconnected:
   if stream.error:raise stream.error
   if stream.drained_at is not None and time.monotonic()-stream.drained_at>=.24:break
   if det is not None and not session.half_duplex:
    elapsed=time.monotonic()-start
    if barge is None and elapsed>=.4:
     floor=engine._tail_rms(det_path,.3)
     barge=engine._BargeState(min(max(engine.BARGE_RMS_MIN,floor*2),engine.RMS_CAP))
    elif barge is not None:
     verdict=barge.feed(elapsed,engine._tail_rms(det_path))
     if verdict=='echo':session.half_duplex=True
     elif verdict=='barge':interrupted=True;break
   time.sleep(.08)
 except Exception as caught:
  error=caught
 finally:
  stream.cancel()
  if port is not None:
   try:port.stopTransmit(session.aud)
   except Exception:pass
   port=None;gc.collect()
  if det is not None:
   try:session.aud.stopTransmit(det)
   except Exception:pass
   det=None;gc.collect()
  if det_path:
   try:os.unlink(det_path)
   except OSError:pass
  stream.thread.join(.05)
  publish_metrics(stream.metrics(),tuple(stream.parts))
 if error:raise error
 result.update(ended=session.disconnected,interrupted=interrupted,spoken='' if interrupted else text,unsaid=text if interrupted else '')
 if session.disconnected:return result
 if listen_after:
  if session.half_duplex and not interrupted:time.sleep(engine.POST_SPEAK_DRAIN)
  result['user']=session.listen(max_sec=max_wait)
 result['ended']=session.disconnected
 session.log.append({'who':'claude','text':result['spoken'],'interrupted':interrupted,'unsaid':result['unsaid']})
 if result['user']:session.log.append({'who':'user','text':result['user']})
 return result

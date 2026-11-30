"""A bounded, nonblocking PCM source. Synthesis never runs on the media clock."""
import threading,time
from collections import deque

class SpeechStream:
 def __init__(self,text,producer=None,max_audio_seconds=240):
  self.started=time.monotonic();self.cancelled=threading.Event();self.condition=threading.Condition()
  self.queue=deque();self.parts=[];self.queued_bytes=0;self.generated_bytes=0;self.played_bytes=0
  self.rate=None;self.done=False;self.error=None;self.drained_at=None;self.first_chunk_seconds=None
  self.synthesis_seconds=None;self.first_audio_seconds=None;self.ready_seconds=None;self.buffered_at_start=None
  self.next_work_seconds=0;self.seconds_per_unit=.0025;self.underrun_frames=0;self.max_audio_seconds=max_audio_seconds
  # Finish an in-flight native inference after SIP shutdown rather than letting
  # Python finalize ONNX while its native workers are still running.
  self.thread=threading.Thread(target=self._produce,args=(text,producer));self.thread.start()

 def _produce(self,text,producer):
  try:
   if producer is None:
    from lucius_tts import synthesis_chunks
    producer=synthesis_chunks
   iterator=iter(producer(text,self.cancelled))
   while not self.cancelled.is_set():
    begin=time.monotonic()
    try:chunk=next(iterator)
    except StopIteration:break
    work=time.monotonic()-begin
    with self.condition:
     if self.cancelled.is_set():break
     if not 8000<=chunk.rate<=48000 or len(chunk.pcm)%2:raise ValueError('invalid_synthesis_chunk')
     if self.rate is not None and self.rate!=chunk.rate:raise ValueError('synthesis_rate_changed')
     self.rate=chunk.rate
     if self.generated_bytes+len(chunk.pcm)>self.max_audio_seconds*self.rate*2:raise ValueError('speech_buffer_limit')
     if not chunk.pcm:continue
     self.parts.append(chunk);self.queue.append(memoryview(chunk.pcm));self.queued_bytes+=len(chunk.pcm);self.generated_bytes+=len(chunk.pcm)
     if self.first_chunk_seconds is None:self.first_chunk_seconds=time.monotonic()-self.started
     if not chunk.cached:self.seconds_per_unit=max(self.seconds_per_unit,work/max(chunk.work_units,1)*1.7)
     self.next_work_seconds=chunk.next_work_units*self.seconds_per_unit
     self.condition.notify_all()
   if not self.parts and not self.cancelled.is_set():raise ValueError('empty_synthesis')
  except Exception as error:
   with self.condition:self.error=error
  finally:
   # Closing releases Piper's model lock even when barge-in stops iteration.
   if 'iterator' in locals() and hasattr(iterator,'close'):iterator.close()
   with self.condition:
    self.done=True;self.synthesis_seconds=time.monotonic()-self.started;self.condition.notify_all()

 def ready(self):
  if self.error:raise self.error
  if not self.rate:return False
  seconds=self.queued_bytes/(self.rate*2)
  # A tiny lead-in must not play and then stall behind a long next sentence.
  return self.done or seconds>=max(1.0,self.next_work_seconds+.25)

 def wait_ready(self,disconnected,timeout=45):
  while True:
   if disconnected():self.cancel();return False
   with self.condition:
    if self.ready():
     self.ready_seconds=time.monotonic()-self.started;self.buffered_at_start=self.queued_bytes/(self.rate*2);return True
    if time.monotonic()-self.started>timeout:raise TimeoutError('speech_start_timeout')
    self.condition.wait(.03)

 def read(self,size):
  """Never wait in a clock callback. Pad only final frames or report an underrun."""
  if size<=0 or size%2:raise ValueError('invalid_pcm_frame_size')
  with self.condition:
   pieces=[];remaining=size
   while remaining and self.queue:
    head=self.queue.popleft();count=min(remaining,len(head));pieces.append(head[:count]);remaining-=count
    if count<len(head):self.queue.appendleft(head[count:])
    self.queued_bytes-=count;self.played_bytes+=count
   if pieces and self.first_audio_seconds is None:self.first_audio_seconds=time.monotonic()-self.started
   if remaining and not self.done and not self.cancelled.is_set():self.underrun_frames+=1
   if self.done and not self.queued_bytes and self.drained_at is None:self.drained_at=time.monotonic()
   return b''.join(pieces)+bytes(remaining)

 def cancel(self):
  with self.condition:self.cancelled.set();self.condition.notify_all()

 def metrics(self):
  with self.condition:
   return {'ttsSeconds':round(self.ready_seconds or time.monotonic()-self.started,4),'ttsFirstChunkSeconds':round(self.first_chunk_seconds or 0,4),'ttsFirstAudioSeconds':round(self.first_audio_seconds or 0,4),'ttsSynthesisSeconds':round(self.synthesis_seconds or time.monotonic()-self.started,4),'ttsChunkCount':len(self.parts),'ttsBufferedSecondsAtStart':round(self.buffered_at_start or 0,4),'ttsUnderrunFrames':self.underrun_frames,'streamingPlayback':True,'cached':bool(self.parts) and all(c.cached for c in self.parts)}

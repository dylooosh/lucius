import threading,time,unittest
from types import SimpleNamespace
from lucius_stream import SpeechStream

def chunk(pcm,units=1,next_units=0):return SimpleNamespace(pcm=pcm,rate=16000,work_units=units,next_work_units=next_units,cached=False)

class StreamTest(unittest.TestCase):
 def test_first_sentence_can_play_before_remaining_synthesis_finishes(self):
  release=threading.Event()
  def produce(text,cancelled):
   yield chunk(b'\x01\x02'*32000,100,20)
   release.wait(2);yield chunk(b'\x03\x04'*16000)
  stream=SpeechStream('synthetic',produce)
  try:
   self.assertTrue(stream.wait_ready(lambda:False));self.assertFalse(stream.done)
   self.assertEqual(stream.read(320),b'\x01\x02'*160)
   release.set();stream.thread.join(1)
   first_rest=stream.read(64000-320);second=stream.read(32000)
   self.assertEqual(first_rest,b'\x01\x02'*(32000-160));self.assertEqual(second,b'\x03\x04'*16000)
   self.assertEqual(stream.underrun_frames,0)
  finally:release.set();stream.cancel();stream.thread.join(1)

 def test_tiny_leadin_waits_for_long_next_sentence_and_preserves_pcm_order(self):
  release=threading.Event()
  def produce(text,cancelled):
   yield chunk(b'\x11\x22'*1000,1,10000)
   release.wait(2);yield chunk(b'\x33\x44'*1000)
  stream=SpeechStream('synthetic',produce)
  try:
   with stream.condition:
    stream.condition.wait_for(lambda:bool(stream.parts),1)
    self.assertFalse(stream.ready())
   release.set();self.assertTrue(stream.wait_ready(lambda:False))
   self.assertEqual(stream.read(4000),b'\x11\x22'*1000+b'\x33\x44'*1000)
   self.assertEqual(stream.underrun_frames,0)
  finally:release.set();stream.cancel();stream.thread.join(1)

 def test_read_never_blocks_and_final_frame_padding_is_not_an_underrun(self):
  def produce(text,cancelled):yield chunk(b'\x01\x02'*10)
  stream=SpeechStream('synthetic',produce);stream.thread.join(1)
  self.assertTrue(stream.wait_ready(lambda:False))
  self.assertEqual(stream.read(40),b'\x01\x02'*10+bytes(20));self.assertEqual(stream.underrun_frames,0)
  self.assertIsNotNone(stream.drained_at)

 def test_cancelled_speech_never_adds_later_chunks(self):
  release=threading.Event()
  def produce(text,cancelled):
   yield chunk(bytes(64000));release.wait(2);yield chunk(bytes(32000))
  stream=SpeechStream('synthetic',produce)
  self.assertTrue(stream.wait_ready(lambda:False));stream.cancel();release.set();stream.thread.join(1)
  self.assertEqual(len(stream.parts),1)

 def test_errors_and_memory_bound_surface_before_playback(self):
  def produce(text,cancelled):yield chunk(bytes(64000))
  stream=SpeechStream('synthetic',produce,max_audio_seconds=1);stream.thread.join(1)
  with self.assertRaisesRegex(ValueError,'speech_buffer_limit'):stream.wait_ready(lambda:False)

if __name__=='__main__':unittest.main()

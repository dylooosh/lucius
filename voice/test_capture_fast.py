import unittest
from lucius_capture import capture_turn
class CaptureTests(unittest.TestCase):
 def run_capture(self,energy,hangup=lambda t:False):
  clock=[0.0];stats={}
  def sleep(s):clock[0]+=s
  def forbidden():raise AssertionError('STT snapshot attempted during speech')
  result=capture_turn(forbidden,lambda:hangup(clock[0]),energy_fn=lambda:energy(clock[0]),stats=stats,clock=lambda:clock[0],sleep=sleep,start_timeout=2,end_silence=1,max_sec=8)
  return result,stats
 def test_sentence_ends_without_transcribing_growing_audio(self):
  _,s=self.run_capture(lambda t:1500 if .3<t<1.3 else 2)
  self.assertEqual(s['exit'],'end_silence');self.assertLess(s['dur'],2.5);self.assertGreater(s['voiced_polls'],0)
 def test_silence_does_not_count_as_speech(self):
  _,s=self.run_capture(lambda t:2);self.assertEqual(s['exit'],'start_timeout');self.assertEqual(s['voiced_polls'],0)
 def test_hangup_stops_capture(self):
  r,s=self.run_capture(lambda t:1000,lambda t:t>.7);self.assertIsNone(r);self.assertLess(s['dur'],.8)
if __name__=='__main__':unittest.main()

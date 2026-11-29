import unittest,wave,tempfile,os,json
from lucius_stt import recognition_fields,transcribe,recognition_metrics

class SttTest(unittest.TestCase):
    def test_short_window_keeps_whole_capture_and_padding(self):
        with tempfile.TemporaryDirectory() as folder:
            for seconds in [1,5,10,15]:
                path=folder+'/synthetic.wav'
                with wave.open(path,'wb') as audio:
                    audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(b'\0\0'*(seconds*16000))
                fields=recognition_fields(path)
                self.assertGreaterEqual(fields['audio_ctx'],seconds*50+64)
                self.assertLess(fields['audio_ctx'],1500)
                self.assertEqual(fields['best_of'],1)
                self.assertEqual(fields['temperature_inc'],0)
                self.assertEqual(fields['token_timestamps'],'false')

    def test_uncertain_speech_is_not_silently_treated_as_a_financial_answer(self):
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self):return json.dumps({'text':'That was rent.','segments':[{'avg_logprob':-1.8,'no_speech_prob':.8}]}).encode()
        with tempfile.TemporaryDirectory() as folder:
            path=folder+'/synthetic.wav'
            with wave.open(path,'wb') as audio:
                audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(bytes(32000))
            self.assertEqual(transcribe(path,request=lambda *args,**kwargs:Response()),'')
            self.assertEqual(recognition_metrics()['status'],'uncertain')

    def test_timeout_does_not_start_a_second_decoder(self):
        requests=[]
        def unavailable(request,timeout):
            requests.append(timeout);raise TimeoutError()
        with tempfile.TemporaryDirectory() as folder:
            path=folder+'/synthetic.wav'
            with wave.open(path,'wb') as audio:
                audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(bytes(32000))
            self.assertEqual(transcribe(path,request=unavailable),'')
            self.assertEqual(requests,[3]);self.assertEqual(recognition_metrics()['status'],'unavailable')

    def test_confident_repeated_sentence_is_not_committed_as_an_answer(self):
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self):return json.dumps({'text':('What is my savings target? '*4),'segments':[{'avg_logprob':-.1,'no_speech_prob':.01}]}).encode()
        with tempfile.TemporaryDirectory() as folder:
            path=folder+'/synthetic.wav'
            with wave.open(path,'wb') as audio:
                audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(bytes(32000))
            self.assertEqual(transcribe(path,request=lambda *a,**kw:Response()),'')
            self.assertEqual(recognition_metrics()['status'],'uncertain')
            self.assertTrue(recognition_metrics()['repetitionDetected'])

if __name__=='__main__':unittest.main()

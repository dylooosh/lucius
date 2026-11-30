import importlib.util,unittest,tempfile,wave,sys,os,pathlib
from types import SimpleNamespace
from unittest.mock import patch

class TtsCacheTest(unittest.TestCase):
    def test_prewarmed_audio_keeps_native_samples_and_private_per_playback_files(self):
        calls=[]
        class FakeVoice:
            @classmethod
            def load(cls,_):return cls()
            def phonemize(self,text):return [list(text),list('next')]
            def synthesize(self,text,syn_config):
                calls.append(text)
                yield SimpleNamespace(sample_rate=22050,sample_width=2,sample_channels=1,audio_int16_bytes=b'\0\0'*2205)
                yield SimpleNamespace(sample_rate=22050,sample_width=2,sample_channels=1,audio_int16_bytes=b'\x01\x02'*2205)
        fake=SimpleNamespace(PiperVoice=FakeVoice,SynthesisConfig=lambda **kwargs:kwargs)
        spec=importlib.util.spec_from_file_location('tts_fixture',pathlib.Path(__file__).with_name('lucius_tts.py'));module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{'piper':fake}),patch.dict(os.environ,{'VOICE_PIPER_MODEL':'synthetic','VOICE_NORMAN_PROFILE':'original'}):
            spec.loader.exec_module(module)
            with tempfile.TemporaryDirectory() as folder,patch.object(module.tempfile,'tempdir',folder):
                module.prewarm(['Synthetic acknowledgement'])
                one=module.tts_to_wav('Synthetic acknowledgement');two=module.tts_to_wav('Synthetic acknowledgement')
                self.assertNotEqual(one,two);self.assertEqual(pathlib.Path(one).read_bytes(),pathlib.Path(two).read_bytes());self.assertEqual(len(calls),1)
                with wave.open(one,'rb') as audio:
                    self.assertEqual(audio.getframerate(),22050)
                    self.assertEqual(audio.readframes(audio.getnframes()),b'\0\0'*2205+b'\x01\x02'*2205)
                self.assertEqual(os.stat(one).st_mode&0o077,0);self.assertTrue(module.synthesis_metrics()['cached'])
                with patch.dict(os.environ,{'LUCIUS_ASSISTANT_SPEECH_TRACE':folder}):
                    traced=module.tts_to_wav('Synthetic acknowledgement')
                saved=pathlib.Path(folder,'speech-0001.wav')
                self.assertEqual(saved.read_bytes(),pathlib.Path(traced).read_bytes())
                self.assertEqual(saved.stat().st_mode&0o077,0)
                self.assertEqual(module.synthesis_metrics()['assistantClipIndex'],1)

if __name__=='__main__':unittest.main()

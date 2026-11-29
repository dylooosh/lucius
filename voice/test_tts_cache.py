import importlib.util,unittest,tempfile,wave,sys,os,pathlib
from types import SimpleNamespace
from unittest.mock import patch

class TtsCacheTest(unittest.TestCase):
    def test_prewarmed_audio_keeps_native_samples_and_private_per_playback_files(self):
        calls=[]
        class FakeVoice:
            @classmethod
            def load(cls,_):return cls()
            def synthesize_wav(self,text,output,syn_config):
                calls.append(text);output.setnchannels(1);output.setsampwidth(2);output.setframerate(22050);output.writeframes(b'\0\0'*2205)
        fake=SimpleNamespace(PiperVoice=FakeVoice,SynthesisConfig=lambda **kwargs:kwargs)
        spec=importlib.util.spec_from_file_location('tts_fixture',pathlib.Path(__file__).with_name('lucius_tts.py'));module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{'piper':fake}),patch.dict(os.environ,{'VOICE_PIPER_MODEL':'synthetic','VOICE_NORMAN_PROFILE':'original'}):
            spec.loader.exec_module(module)
            with tempfile.TemporaryDirectory() as folder,patch.object(module.tempfile,'tempdir',folder):
                module.prewarm(['Synthetic acknowledgement'])
                one=module.tts_to_wav('Synthetic acknowledgement');two=module.tts_to_wav('Synthetic acknowledgement')
                self.assertNotEqual(one,two);self.assertEqual(pathlib.Path(one).read_bytes(),pathlib.Path(two).read_bytes());self.assertEqual(len(calls),1)
                with wave.open(one,'rb') as audio:self.assertEqual(audio.getframerate(),22050)
                self.assertEqual(os.stat(one).st_mode&0o077,0);self.assertTrue(module.synthesis_metrics()['cached'])

if __name__=='__main__':unittest.main()

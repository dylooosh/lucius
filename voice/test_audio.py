import unittest
from types import SimpleNamespace
from lucius_audio import prefer_wideband,configure_media

class AudioTest(unittest.TestCase):
    def test_wideband_preference_preserves_compatible_fallback(self):
        changes=[]
        endpoint=SimpleNamespace(codecEnum2=lambda:[SimpleNamespace(codecId=x) for x in ['opus/48000/2','G722/16000/1','PCMU/8000/1']],codecSetPriority=lambda c,p:changes.append((c,p)))
        prefer_wideband(endpoint)
        self.assertEqual(changes,[('opus/48000/2',255),('G722/16000/1',240)])
        config=SimpleNamespace(medConfig=SimpleNamespace())
        configure_media(config)
        self.assertEqual(config.medConfig.clockRate,16000)
        self.assertEqual(config.medConfig.quality,10)

    def test_unavailable_wideband_does_not_disable_working_codecs(self):
        endpoint=SimpleNamespace(codecEnum2=lambda:[SimpleNamespace(codecId='PCMU/8000/1')],codecSetPriority=lambda *args:self.fail('unexpected change'))
        prefer_wideband(endpoint)

if __name__=='__main__':unittest.main()

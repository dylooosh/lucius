import unittest
from types import SimpleNamespace
from lucius_diagnostics import call_metrics

class DiagnosticsTest(unittest.TestCase):
    def test_only_numeric_media_counters_are_retained(self):
        stats=SimpleNamespace(pkt=10,loss=2,discard=1,jitterUsec=SimpleNamespace(mean=150,max=500),secret='never export')
        call=SimpleNamespace(getStreamStat=lambda i:SimpleNamespace(rtcp=SimpleNamespace(rxStat=stats,txStat=stats,peerSdes='private peer identity',rttUsec=SimpleNamespace(mean=200,max=400))))
        result=call_metrics(call)
        self.assertEqual(result['receivedLost'],2)
        self.assertTrue(all(type(v) in (int,float) for v in result.values()))
        self.assertNotIn('peerSdes',result)

    def test_ended_call_metrics_do_not_break_cleanup(self):
        def ended(_):raise RuntimeError('ended')
        self.assertEqual(call_metrics(SimpleNamespace(getStreamStat=ended)),{})

    def test_codec_caps_are_numeric_and_peer_metadata_is_never_exported(self):
        codec=SimpleNamespace(info=SimpleNamespace(clockRate=48000,avgBps=0),setting=SimpleNamespace(encFmtp=[SimpleNamespace(name='maxplaybackrate',val='16000'),SimpleNamespace(name='peer',val='private'),SimpleNamespace(name='usedtx',val='not-a-number')]))
        call=SimpleNamespace(getStreamInfo=lambda _:SimpleNamespace(audCodecParam=codec))
        result=call_metrics(call)
        self.assertEqual(result['encoderMaximumPlaybackRate'],16000)
        self.assertEqual(result['codecSampleRate'],48000)
        self.assertTrue(all(type(v) in (int,float) for v in result.values()))

if __name__=='__main__':unittest.main()

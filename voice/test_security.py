import types,unittest
from lucius_security import configure_tls_transport,require_secure_media
class SecurityTests(unittest.TestCase):
    def test_sip_has_only_verified_tls_and_no_plaintext_transport_fallback(self):
        created=[]
        pj=types.SimpleNamespace(TransportConfig=lambda:types.SimpleNamespace(tlsConfig=types.SimpleNamespace()),PJSIP_TLSV1_2_METHOD=12,PJSIP_TRANSPORT_TLS=2)
        endpoint=types.SimpleNamespace(transportCreate=lambda kind,config:created.append((kind,config)))
        configure_tls_transport(endpoint,pj)
        self.assertEqual(len(created),1);self.assertEqual(created[0][0],pj.PJSIP_TRANSPORT_TLS)
        config=created[0][1].tlsConfig;self.assertTrue(config.verifyServer);self.assertEqual(config.CaListFile,'/etc/ssl/certs/ca-certificates.crt')
    def test_srtp_requires_a_tls_signaling_path(self):
        account=types.SimpleNamespace(mediaConfig=types.SimpleNamespace());pj=types.SimpleNamespace(PJMEDIA_SRTP_MANDATORY=2)
        require_secure_media(account,pj);self.assertEqual(account.mediaConfig.srtpUse,pj.PJMEDIA_SRTP_MANDATORY);self.assertEqual(account.mediaConfig.srtpSecureSignaling,1)
if __name__=='__main__':unittest.main()

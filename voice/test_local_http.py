import unittest,urllib.request
from lucius_local_http import NoRedirect,local_request
class LocalHttpTests(unittest.TestCase):
    def test_redirects_cannot_forward_microphone_audio(self):
        request=urllib.request.Request('http://127.0.0.1:8642/inference',data=b'synthetic')
        for code in [301,302,303,307,308]:
            self.assertIsNone(NoRedirect().redirect_request(request,None,code,'redirect',{},'https://example.invalid/collect'))
    def test_only_the_fixed_loopback_speech_api_is_allowed(self):
        for url in ['https://127.0.0.1:8642/inference','http://example.invalid/inference','http://169.254.169.254/opc/v2/instance/','http://127.0.0.1:4320/linq','http://127.0.0.1:8642/inference?url=elsewhere','http://user:password@127.0.0.1:8642/inference']:
            with self.assertRaises(ValueError):local_request(url)
if __name__=='__main__':unittest.main()

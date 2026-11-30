"""Local audio must never follow a redirect or an environment proxy."""
import urllib.request,urllib.parse
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,request,fp,code,message,headers,newurl):
        return None
def local_request(request,timeout=3):
    url=request.full_url if isinstance(request,urllib.request.Request) else request
    parsed=urllib.parse.urlsplit(url)
    if parsed.scheme!='http' or parsed.hostname!='127.0.0.1' or parsed.port!=8642 or parsed.path not in ['/health','/inference'] or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError('invalid_local_speech_endpoint')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    return opener.open(request,timeout=timeout)

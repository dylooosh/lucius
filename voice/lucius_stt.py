import math,wave,json,time,re,urllib.request
from lucius_local_http import local_request
from lucius_pcm import recognition_wav
_last={}

def recognition_metrics():return dict(_last)
def reset_recognition_metrics():
    global _last
    _last={}

def recognition_ready(request=local_request):
    try:
        with request('http://127.0.0.1:8642/health',timeout=1) as response:return response.status==200
    except Exception:return False

def recognition_fields(path):
    with wave.open(path,'rb') as audio:duration=audio.getnframes()/audio.getframerate()
    if duration>20:raise ValueError('utterance_exceeds_capture_bound')
    # Preserve the entire utterance plus padding, avoiding a full 30 s encoder window.
    context=min(1500,max(512,math.ceil((duration*50+64)/64)*64))
    return {'best_of':1,'beam_size':1,'audio_ctx':context,'temperature':0,'temperature_inc':0,'max_context':0,'language':'en','response_format':'verbose_json','token_timestamps':'false','no_timestamps':'true','no_language_probabilities':'true'}

def transcribe(path,request=local_request):
    global _last
    started=time.monotonic();reset_recognition_metrics()
    try:
        fields=recognition_fields(path);boundary='LuciusLocalSpeechBoundary';body=b''
        for name,value in fields.items():body+=(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode()
        body+=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\nContent-Type: audio/wav\r\n\r\n').encode()+recognition_wav(path)+(f'\r\n--{boundary}--\r\n').encode()
        outgoing=urllib.request.Request('http://127.0.0.1:8642/inference',data=body,headers={'Content-Type':f'multipart/form-data; boundary={boundary}'})
        with request(outgoing,timeout=3) as response:data=json.loads(response.read())
        text=data.get('text','').strip();segments=data.get('segments',[])
        logprobs=[s['avg_logprob'] for s in segments if type(s.get('avg_logprob')) in (int,float) and math.isfinite(s['avg_logprob'])]
        silence=[s['no_speech_prob'] for s in segments if type(s.get('no_speech_prob')) in (int,float) and math.isfinite(s['no_speech_prob'])]
        # A confident decoder can still hallucinate a repeated sentence. Reject
        # the ambiguous result instead of silently editing a financial answer.
        words=re.findall(r"[\w']+",text.lower())
        repeated=any(len(words)%size==0 and len(words)//size>=3 and words==words[:size]*(len(words)//size) for size in range(3,len(words)//3+1))
        uncertain=not text or not logprobs or min(logprobs)<-1.0 or (silence and max(silence)>.6) or repeated
        control=bool(re.search(r"\b(?:stop calling|do not call|don't call|hang up)\b",text,re.I))
        _last={'status':'control' if control else 'uncertain' if uncertain else 'ready','serverSeconds':round(time.monotonic()-started,4),'audioContextFrames':fields['audio_ctx']}
        if repeated:_last['repetitionDetected']=True
        if logprobs:_last['minimumLogprob']=min(logprobs)
        if silence:_last['maximumNoSpeechProbability']=max(silence)
        return text if control or not uncertain else ''
    except Exception as error:
        code=getattr(error,'code',None)
        _last={'status':'unavailable','serverSeconds':round(time.monotonic()-started,4),'errorType':type(error).__name__,'httpStatus':code if type(code) is int else None}
        return ''

"""PCM boundaries for live recorders and the independent 16 kHz recognizer."""
import io,math,os,struct,subprocess,tempfile,wave

def _live_format(stream):
    if stream.read(12)[:4]!=b'RIFF':raise ValueError('invalid_wave')
    stream.seek(8)
    if stream.read(4)!=b'WAVE':raise ValueError('invalid_wave')
    fmt=None
    # A recorder's RIFF/data lengths may remain zero until it closes. Locate the
    # real data chunk instead of assuming a 44-byte header or a 16 kHz clock.
    for _ in range(32):
        header=stream.read(8)
        if len(header)!=8:raise ValueError('missing_wave_data')
        kind,length=struct.unpack('<4sI',header)
        if kind==b'data':
            if fmt is None:raise ValueError('missing_wave_format')
            return (*fmt,stream.tell())
        if length>65536:raise ValueError('invalid_wave_chunk')
        if kind==b'fmt ':
            data=stream.read(length)
            if len(data)<16:raise ValueError('invalid_wave_format')
            encoding,channels,rate,_,align,bits=struct.unpack('<HHIIHH',data[:16])
            if encoding!=1 or channels not in (1,2) or not 8000<=rate<=96000 or bits!=16 or align!=channels*2:raise ValueError('unsupported_wave_format')
            fmt=(channels,rate)
        else:stream.seek(length,1)
        if length%2:stream.seek(1,1)
    raise ValueError('missing_wave_data')

def tail_rms(path,seconds=.25):
    try:
        with open(path,'rb') as stream:
            channels,rate,offset=_live_format(stream)
            size=os.fstat(stream.fileno()).st_size;align=channels*2
            available=max(0,(size-offset)//align)*align
            count=min(available,max(1,int(rate*seconds))*align)
            stream.seek(offset+available-count);raw=stream.read(count)
        samples=len(raw)//2
        if not samples:return 0.0
        values=struct.unpack('<%dh'%samples,raw[:samples*2])
        return math.sqrt(sum(v*v for v in values)/samples)
    except (OSError,ValueError,struct.error):return 0.0

def wav_snapshot(path):
    try:
        with open(path,'rb') as stream:
            channels,rate,offset=_live_format(stream)
            size=os.fstat(stream.fileno()).st_size
            if size-offset>20*rate*channels*2:raise ValueError('utterance_exceeds_capture_bound')
            pcm=stream.read();pcm=pcm[:len(pcm)//(channels*2)*(channels*2)]
        if not pcm:return ''
    except (OSError,ValueError,struct.error):return ''
    fd,destination=tempfile.mkstemp(suffix='.wav');os.close(fd)
    try:
        with wave.open(destination,'wb') as output:
            output.setnchannels(channels);output.setsampwidth(2);output.setframerate(rate);output.writeframes(pcm)
        return destination
    except Exception:
        os.unlink(destination);raise

def recognition_wav(path):
    path=os.fspath(path)
    with wave.open(path,'rb') as audio:
        rate=audio.getframerate();frames=audio.getnframes();channels=audio.getnchannels()
        if audio.getsampwidth()!=2 or channels not in (1,2) or not 8000<=rate<=96000 or frames/rate>20:raise ValueError('unsupported_recognition_audio')
    if rate==16000 and channels==1:
        with open(path,'rb') as audio:return audio.read()
    # Convert actual samples, never relabel a 48 kHz recording as 16 kHz.
    result=subprocess.run(['ffmpeg','-nostdin','-v','error','-i',path,'-af','aresample=resampler=soxr:precision=28','-ar','16000','-ac','1','-f','s16le','pipe:1'],capture_output=True,check=True,timeout=2)
    pcm=result.stdout
    if not pcm or len(pcm)%2 or len(pcm)>20*16000*2:raise ValueError('invalid_recognition_conversion')
    output=io.BytesIO()
    with wave.open(output,'wb') as audio:
        audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(16000);audio.writeframes(pcm)
    return output.getvalue()

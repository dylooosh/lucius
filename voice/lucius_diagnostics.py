"""Numeric media health only: no audio, transcript, IP address or SIP credential retention."""
import math

def call_metrics(call):
    metrics={}
    try:
        rtcp=call.getStreamStat(0).rtcp
        for prefix,side in [('received',getattr(rtcp,'rxStat',None)),('sent',getattr(rtcp,'txStat',None))]:
            for name,field in [('Packets','pkt'),('Bytes','bytes'),('Lost','loss'),('Discarded','discard'),('Reordered','reorder'),('Duplicates','dup')]:
                value=getattr(side,field,None)
                if type(value) in (int,float) and math.isfinite(value):metrics[prefix+name]=value
            for name,field in [('JitterMeanUsec','mean'),('JitterMaxUsec','max')]:
                value=getattr(getattr(side,'jitterUsec',None),field,None)
                if type(value) in (int,float) and math.isfinite(value):metrics[prefix+name]=value
        for name,field in [('roundTripMeanUsec','mean'),('roundTripMaxUsec','max')]:
            value=getattr(getattr(rtcp,'rttUsec',None),field,None)
            if type(value) in (int,float) and math.isfinite(value):metrics[name]=value
    except Exception:
        pass
    try:
        info=call.getStreamInfo(0).audCodecParam
        for name,field in [('codecSampleRate','clockRate'),('codecChannels','channelCnt'),('codecAverageBitsPerSecond','avgBps'),('codecMaximumBitsPerSecond','maxBps'),('codecFrameMilliseconds','frameLen')]:
            value=getattr(info.info,field,None)
            if type(value) in (int,float) and math.isfinite(value):metrics[name]=value
        allowed={'maxplaybackrate':'MaximumPlaybackRate','sprop-maxcapturerate':'CaptureRate','maxaveragebitrate':'MaximumAverageBitrate','stereo':'Stereo','useinbandfec':'Fec','usedtx':'Dtx','minptime':'MinimumPacketMilliseconds'}
        for direction,field in [('encoder','encFmtp'),('decoder','decFmtp')]:
            for parameter in getattr(info.setting,field,[]):
                name=allowed.get(parameter.name.lower());value=parameter.val
                if name and isinstance(value,str) and value.isascii() and value.isdigit() and len(value)<=8:metrics[direction+name]=int(value)
    except Exception:
        pass
    return metrics

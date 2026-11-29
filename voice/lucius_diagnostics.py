"""Numeric media health only: no audio, transcript, IP address or SIP credential retention."""
import math

def call_metrics(call):
    metrics={}
    try:
        rtcp=call.getStreamStat(0).rtcp
        for prefix,side in [('received',getattr(rtcp,'rxStat',None)),('sent',getattr(rtcp,'txStat',None))]:
            for name,field in [('Packets','pkt'),('Lost','loss'),('Discarded','discard'),('Reordered','reorder'),('Duplicates','dup')]:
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
    return metrics

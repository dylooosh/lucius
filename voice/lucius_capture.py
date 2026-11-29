"""Energy endpointing: never run expensive STT while the caller is speaking."""
import time
_last_metrics={}

def capture_metrics():
    return dict(_last_metrics)

def capture_turn(snapshot_fn,is_disconnected,max_sec=15.0,start_timeout=8.0,end_silence=1.0,energy_fn=None,end_rms=600,stats=None,clock=time.monotonic,sleep=time.sleep):
    global _last_metrics
    start=clock();last_voice=None;polls=voiced=0;peak=0.0;reason='max_sec'
    if energy_fn is None:raise ValueError('energy_source_required')
    while clock()-start<max_sec:
        sleep(.05)
        if is_disconnected():reason='hangup';break
        elapsed=clock()-start;rms=energy_fn();peak=max(peak,rms);polls+=1
        if rms>end_rms:last_voice=elapsed;voiced+=1
        if last_voice is None and elapsed>=start_timeout:reason='start_timeout';break
        if last_voice is not None and elapsed-last_voice>=end_silence:reason='end_silence';break
    if stats is not None:stats.update(exit=reason,dur=clock()-start,rms_max=peak,thresh=end_rms,polls=polls,voiced_polls=voiced,snaps=0,words=0)
    _last_metrics={'speechPeakRms':round(peak,2),'speechPolls':voiced,'thresholdRms':end_rms,'captureSeconds':round(clock()-start,4),'endpointWaitSeconds':round(clock()-start-last_voice,4) if last_voice is not None else None}
    return None if reason=='hangup' else ''

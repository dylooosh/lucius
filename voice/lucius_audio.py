def configure_media(config):
    # Preserve Norman's native bandwidth through playback. Recognition has its
    # own explicit 16 kHz conversion; it must not constrain the call bridge.
    config.medConfig.clockRate = 48000
    config.medConfig.quality = 10
    config.medConfig.noVad = True
    config.medConfig.jbInit = 80
    config.medConfig.jbMinPre = 40
    config.medConfig.jbMaxPre = 240
    config.medConfig.jbMax = 500

def prefer_wideband(endpoint):
    available = {codec.codecId for codec in endpoint.codecEnum2()}
    for codec, priority in [('opus/48000/2', 255), ('G722/16000/1', 240)]:
        if codec in available:
            endpoint.codecSetPriority(codec, priority)
    if 'opus/48000/2' in available:
        # Advertise loss concealment/FEC and reserve encoder resilience. This is an
        # expected-loss hint, not an assertion about measured network loss.
        param=endpoint.codecGetParam('opus/48000/2')
        param.setting.vad=False
        param.setting.plc=True
        param.setting.packetLoss=10
        param.setting.frmPerPkt=1
        endpoint.codecSetParam('opus/48000/2',param)
        opus=endpoint.getCodecOpusConfig()
        opus.packet_loss=10
        opus.channel_cnt=1
        opus.frm_ptime=20
        opus.frm_ptime_denum=0
        endpoint.setCodecOpusConfig(opus)

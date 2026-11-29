def configure_media(config):
    # Keep the proven 16 kHz capture path; use the best resampler for native-rate TTS.
    config.medConfig.clockRate = 16000
    config.medConfig.quality = 10

def prefer_wideband(endpoint):
    available = {codec.codecId for codec in endpoint.codecEnum2()}
    for codec, priority in [('opus/48000/2', 255), ('G722/16000/1', 240)]:
        if codec in available:
            endpoint.codecSetPriority(codec, priority)

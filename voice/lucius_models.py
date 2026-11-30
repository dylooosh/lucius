"""Only explicitly installed and supported Piper models may be selected."""
from pathlib import Path

def piper_model_path(root,voice='en_US-norman-medium'):
    if voice not in ('en_US-norman-medium','en_US-joe-medium'):
        raise ValueError('unsupported_piper_voice')
    return str(Path(root)/'.piper-voices'/(voice+'.onnx'))

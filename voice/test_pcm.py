import io,math,os,pathlib,shutil,struct,tempfile,unittest,wave
from lucius_pcm import tail_rms,wav_snapshot,recognition_wav

def write_audio(path,rate,values):
    with wave.open(str(path),'wb') as audio:
        audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(rate);audio.writeframes(struct.pack('<%dh'%len(values),*values))

class PcmTest(unittest.TestCase):
    def test_live_tail_uses_actual_clock_and_snapshot_ignores_stale_lengths(self):
        with tempfile.TemporaryDirectory() as folder:
            for rate in (16000,48000):
                path=pathlib.Path(folder,'live.wav')
                write_audio(path,rate,[9000]*(rate//2)+[1000]*(rate//4))
                raw=bytearray(path.read_bytes());struct.pack_into('<I',raw,4,36);struct.pack_into('<I',raw,40,0)
                # Include an extra chunk: a WAV header need not be 44 bytes.
                raw=raw[:36]+b'JUNK'+struct.pack('<I',4)+b'test'+raw[36:]
                path.write_bytes(raw)
                self.assertAlmostEqual(tail_rms(path,.25),1000)
                snap=wav_snapshot(path)
                try:
                    with wave.open(snap,'rb') as audio:
                        self.assertEqual(audio.getframerate(),rate);self.assertEqual(audio.getnframes(),rate*3//4)
                    self.assertEqual(os.stat(snap).st_mode&0o077,0)
                finally:os.unlink(snap)

    @unittest.skipUnless(shutil.which('ffmpeg'),'ffmpeg integration runs on the voice host')
    def test_48k_capture_is_resampled_not_relabelled_and_high_band_is_filtered(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder,'tones.wav');rate=48000
            # The 12 kHz component must not alias to 4 kHz in recognition audio.
            values=[round(6000*math.sin(2*math.pi*1000*n/rate)+6000*math.sin(2*math.pi*12000*n/rate)) for n in range(rate)]
            write_audio(path,rate,values)
            with wave.open(io.BytesIO(recognition_wav(path)),'rb') as audio:
                self.assertEqual(audio.getframerate(),16000);self.assertEqual(audio.getnframes(),16000)
                pcm=audio.readframes(16000);samples=struct.unpack('<16000h',pcm)
            def amplitude(f):return abs(sum(x*complex(math.cos(2*math.pi*f*n/16000),-math.sin(2*math.pi*f*n/16000)) for n,x in enumerate(samples)))/len(samples)*2
            self.assertGreater(amplitude(1000),5900);self.assertLess(amplitude(4000),20)

if __name__=='__main__':unittest.main()

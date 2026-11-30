# Voice integration

Original bridge, capture and synthesis adapters are Lucius source. `ringback.patch` modifies Apache-2.0 Ringback, pinned to `dfadf47ef5f106079cb11d48daaa4da39825e140`; its license is retained in `RINGBACK-LICENSE`. Modifications enable TLS verification, explicit media addressing, single-pass endpoint detection, silence rejection and persistent Norman synthesis.

Install dependencies according to the reviewed upstream [Linux instructions](https://github.com/mohitbadwal/ringback/blob/dfadf47ef5f106079cb11d48daaa4da39825e140/docs/SETUP_LINUX.md). The bridge expects pjproject 2.17, whisper.cpp, ffmpeg and Piper under `/var/lib/lucius/voice-build`; it is not a complete portable installer. Piper and all other dependencies retain their own licenses. Piper's current implementation is GPL-3.0; separately installed packages are not relicensed by Lucius's MIT license.

The `piperVoice` setting selects an explicitly installed model: `en_US-norman-medium` (the compatibility default) or `en_US-joe-medium`, both at 22,050 Hz. The upstream [Norman model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/norman/medium/MODEL_CARD) and [Joe model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/joe/medium/MODEL_CARD) identify their training-source provenance. Verify downloaded artifacts rather than silently accepting another voice. Joe's current model requires Piper 1.5 or newer; use its model-provided inference defaults.

- Norman ONNX SHA256: `b9739443232a80a59c7d18810dd856899bf16a7964725f5ab81ea49b1351cb71`
- Norman JSON SHA256: `6c2db7f558a4a8deb9fe822583c1c5105f6c4e834dd0f9de8ad17a888ee9fe1d`
- Joe ONNX SHA256: `abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2`
- Joe JSON SHA256: `9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56`
- Whisper tiny.en SHA256: `921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f`

`python3 -m unittest discover -s voice -p 'test*.py'` runs synthetic endpoint and IPC checks without calling anyone. These do not establish actual phone, SIP, microphone or speech quality readiness.

Audio preferences put available Opus and G.722 ahead of legacy codecs without removing compatible fallbacks. Norman is synthesized at its native sample rate, then the bridge uses its highest-quality resampler to feed a 48 kHz conference clock. Inbound recognition is separately converted to 16 kHz mono with ffmpeg/libsoxr; live energy measurements read the real WAV rate and data offset. The Opus RTP clock alone does not establish the encoded bandwidth. Each device test must record the actually negotiated codec; configuration alone does not prove what the phone used.

Call diagnostics retain numeric packet-loss, jitter and interruption counters only. Opus uses an expected-loss hint and negotiated FEC/PLC, fixed 20 ms mono frames, continuous transmission and modest receive buffering. These are resilience settings, not evidence that a real phone path is loss-free or accepted by the owner.

The dedicated Whisper service owns recognition. Voice requests disable temperature retries and token timestamps, use bounded short-utterance context, and never launch a competing CLI decoder. Uncertain recognition, including confidently repeated whole sentences, gets a GPT-generated clarification; silence keeps the call open and does not silently become a financial answer. Confidence scores do not verify a date or amount. Structured income/obligation confirmation remains an onboarding gate.

Piper keeps a small in-memory audio cache per call, uses two inference threads with idle spinning disabled, and prepares the current GPT-generated opening before dialing. The caller leaves a final playback drain before hang-up. Temporary speech files are restricted to a private call directory and removed on normal cleanup. No owner voice recording is included in the repository.

Spoken presentation renders exact ledger cents as words, omits zero cents and uses natural date/percentage wording. Displayed text and stored financial facts retain their original values. Normal replies, greetings, transitions and goodbyes come from ChatGPT. A current explicit owner sign-off is required to hang up; silence and model end flags alone never authorize it. The controller has no routine wrap-up script or fixed call-duration cutoff.

Operator diagnostics require explicit device readiness. `--approved-test --audio-path-check` compares the same cached sample on speaker and earpiece; it does not establish real conversation quality. `--approved-test --conversation-check --trace-assistant-speech` runs real conversational replies and optionally retains the exact native assistant WAVs for comparison. Explain and obtain consent for that retention before running it. Traces live in private `voice-diagnostics` directories, are disabled in ordinary calls and never contain the microphone recording. Remove them after diagnosis.

The command reader polls the remote disconnect flag while waiting for IPC input. A SIP hang-up must notify the parent and release call resources even when the parent sends no further command. This check observes an existing disconnect; silence still leaves an active call open.

With `streamSpeech` enabled after offline verification, Piper produces its original sentence chunks on a background worker while a continuous native-rate PJSIP `AudioMediaPort` feeds playback. The first sufficiently buffered sentence can play before later synthesis finishes. A short lead-in waits for enough lookahead to avoid a gap. No text is spoken until the completed GPT response has passed financial validation and any mutation has committed. The selected voice, sentence PCM order, original resampling quality and one-second end-of-speech threshold are preserved. Buffer underruns and time to first audio are recorded separately from total synthesis time.

The implementation follows [OpenAI latency guidance](https://developers.openai.com/api/docs/guides/latency-optimization), [Piper sentence generation](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/API_PYTHON.md), and [PJSIP frame callbacks](https://docs.pjsip.org/en/latest/specific-guides/audio/audio_frame_manipulation.html). Piper also documents finer-grained streaming through split encoder/decoder models in its C runtime; this adapter uses the installed Python sentence API. OpenAI semantic VAD belongs to a different voice stack, so its eagerness settings are not copied into this local silence detector.

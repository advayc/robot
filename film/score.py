"""Original plucked-synth score, with a downbeat at each picture cut."""

import wave

import numpy as np


def write_score(path, lengths):
    rate = 48000
    audio = np.zeros((round(sum(lengths) * rate), 2))
    rng = np.random.default_rng(42)
    t = np.arange(rate) / rate

    def add(at, signal, pan=0):
        start = round(at * rate)
        size = min(len(signal), len(audio) - start)
        audio[start : start + size] += signal[:size, None] * np.sqrt([(1 - pan) / 2, (1 + pan) / 2])

    def pluck(at, note, volume, pan, decay):
        phase = 2 * np.pi * 440 * 2 ** ((note - 69) / 12) * t
        envelope = np.minimum(t / 0.008, 1) * np.exp(-t / decay)
        tone = np.sin(phase + 0.28 * np.sin(2 * phase)) + 0.16 * np.sin(3 * phase)
        add(at, volume * tone * envelope, pan)

    offset = 0
    for scene, length in enumerate(lengths):
        beat = length / 12
        for bar in range(3):
            root = (45, 41, 48, 43)[(scene * 3 + bar) % 4]
            third = 3 if root == 45 else 4
            start = offset + bar * 4 * beat
            for i in range(8):
                at = start + i * beat / 2
                note = root + (24, 19, 12 + third, 19, 26, 24, 19, 12 + third)[i]
                pluck(at, note, 0.14 if i % 2 == 0 else 0.09, (-0.42, 0.42)[i % 2], 0.17)
                if i % 4 == 0:
                    pluck(at, root, 0.29, 0, 0.31)
                    add(at, 0.32 * np.sin(2 * np.pi * (48 * t + 2.2 * (1 - np.exp(-t * 32))))
                        * np.exp(-t * 23) * np.minimum(t * 850, 1))
                if i % 4 == 2:
                    noise = rng.normal(size=len(t))
                    add(at, 0.045 * np.diff(noise, prepend=0) * np.exp(-t * 38) * np.minimum(t * 450, 1))
        offset += length

    peak = np.max(np.abs(audio))
    assert 0 < peak < 1
    with wave.open(str(path), "wb") as score:
        score.setparams((2, 2, rate, 0, "NONE", "not compressed"))
        score.writeframes((audio * (28000 / peak)).astype("<i2").tobytes())

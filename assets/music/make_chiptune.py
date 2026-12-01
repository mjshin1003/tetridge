"""Render TETRIDGE's original, seamless 150 BPM chiptune using only the stdlib."""

from array import array
import math
from pathlib import Path
import random
import sys
import wave


RATE = 22050
BEAT = 60 / 150
BARS = 16
samples = array("f", [0.0]) * round(BARS * 4 * BEAT * RATE)
noise = random.Random(20261201)


def voice(note, start, duration, level, shape="pulse", duty=.25):
    if not note:
        return
    frequency = 440 * 2 ** ((note - 69) / 12)
    offset = round(start * RATE)
    for index in range(round(duration * RATE)):
        t = index / RATE
        phase = (t * frequency) % 1
        tone = (2 * (phase < duty) - 1) if shape == "pulse" else 1 - 4 * abs(phase - .5)
        envelope = min(1, t / .004, max(0, (duration - t) / .014))
        samples[(offset + index) % len(samples)] += tone * envelope * level


# All melodies and arrangements below were written for this game.
melodies = [
    [81, 84, 88, 84, 86, 84, 83, 79],
    [81, 84, 89, 88, 84, 81, 79, 76],
    [79, 84, 88, 91, 88, 86, 84, 83],
    [83, 88, 92, 88, 86, 83, 80, 76],
    [81, 83, 84, 88, 91, 88, 84, 81],
    [89, 88, 86, 84, 81, 84, 86, 88],
    [88, 86, 84, 79, 84, 88, 86, 83],
    [80, 83, 88, 86, 83, 80, 76, 0],
    [88, 0, 91, 88, 84, 86, 88, 81],
    [89, 88, 84, 81, 84, 89, 88, 86],
    [91, 88, 84, 88, 86, 84, 83, 79],
    [92, 88, 86, 83, 88, 86, 83, 80],
    [81, 84, 88, 91, 93, 91, 88, 84],
    [89, 88, 86, 84, 86, 88, 89, 86],
    [88, 86, 84, 88, 91, 88, 86, 83],
    [83, 80, 76, 80, 83, 86, 88, 76],
]
chords = [(57, 60, 64), (53, 57, 60), (48, 52, 55), (52, 56, 59)]
for bar, melody in enumerate(melodies):
    start = bar * 4 * BEAT
    chord = chords[bar % 4]
    for step, note in enumerate(melody):
        voice(note, start + step * BEAT / 2, BEAT * .43, .16, duty=.25 if bar < 8 else .5)
    for step in range(16):
        note = chord[(0, 1, 2, 1)[step % 4]] + 12
        voice(note, start + step * BEAT / 4, BEAT * .20, .038, duty=.125)
    for beat in range(4):
        voice(chord[0] - 12 + (7 if beat % 2 else 0), start + beat * BEAT, BEAT * .78, .17, "triangle")
        # Short, pitched kick on the downbeats and a noisy snare on the backbeats.
        for index in range(round(.105 * RATE)):
            t = index / RATE
            envelope = math.exp(-t * 42)
            if beat % 2:
                tone = noise.uniform(-1, 1) * .085 + math.sin(2 * math.pi * 180 * t) * .025
            else:
                phase = 2 * math.pi * (48 * t + 90 * (1 - math.exp(-t * 40)) / 40)
                tone = math.sin(phase) * .16
            samples[(round((start + beat * BEAT) * RATE) + index) % len(samples)] += tone * envelope
    for step in range(8):
        for index in range(round(.025 * RATE)):
            envelope = 1 - index / (.025 * RATE)
            position = round((start + step * BEAT / 2) * RATE) + index
            samples[position % len(samples)] += noise.choice((-1, 1)) * envelope * .025

# Round off the brightest edges, then normalize without clipping.
filtered = array("f")
previous = 0.0
for value in samples:
    previous += .62 * (value - previous)
    filtered.append(previous)
scale = .86 / max(abs(value) for value in filtered)
pcm = array("h")
for index, value in enumerate(filtered):
    edge = min(1, index / 100, (len(filtered) - 1 - index) / 100)
    pcm.append(round(value * scale * edge * 32767))
if sys.byteorder != "little":
    pcm.byteswap()
destination = Path(__file__).with_name("tetridge-chiptune.wav")
with wave.open(str(destination), "wb") as output:
    output.setnchannels(1)
    output.setsampwidth(2)
    output.setframerate(RATE)
    output.writeframes(pcm.tobytes())
print(f"Rendered {len(pcm) / RATE:.1f}s original loop: {destination.name} ({destination.stat().st_size:,} bytes)")

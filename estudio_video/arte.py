"""Recursos originales de la colección El camino a casa."""
from pathlib import Path
from math import pi
import wave
import numpy as np
from PIL import Image, ImageFilter

ASSETS = Path(__file__).resolve().parents[1] / 'orbit-backend/memorial/public'
W, H, FPS = 1920, 1080, 24
SIZE = W, H


def score(path, seconds):
    """Compases de tres segundos. Resolver la melodía en el último plano."""
    rate = 44100
    mix = np.zeros((rate * seconds, 2), dtype='f')
    rng = np.random.default_rng(31)

    def tone(midi, start, length, gain):
        i = int(start * rate)
        n = min(int(length * rate), len(mix) - i)
        t = np.arange(n) / rate
        f = 440 * 2 ** ((midi - 69) / 12)
        amp = gain * (1 - np.exp(-t * 210)) * np.minimum((t[-1] - t) * 4, 1)
        signal = np.zeros(n)
        for j, level in enumerate([1, .38, .18, .072, .05, .017], 1):
            phase = t * f * j * 2 * pi * (1 + .00006 * j * j)
            signal += level * (np.sin(phase) + .5 * np.sin(phase * 1.0015)) * np.exp(-t * (.52 + .27*j))
        pan = np.clip((midi - 56) / 80, -.24, .24)
        mix[i:i+n] += (amp * signal)[:, None] * np.array([1-pan, 1+pan])

    bars = [(38,45,54,61,64), (33,45,52,59,61), (35,42,50,57,62),
            (31,43,50,59,62), (33,40,52,57,62), (38,45,54,57,64)]

    # Cada ciclo alterna el orden de los acordes y las respuestas del piano.
    lines = [(69,73,76), (71,69,66), (69,74,73), (71,69,66), (64,69,61), (62,)]
    sequence = [0,1,2,3,4,2,1,3,0,4]
    count = seconds // 3
    for b in range(count):
        k = 5 if b == count-1 else 4 if b == count-2 else sequence[b % len(sequence)]
        for j, note in enumerate(bars[k]):
            tone(note, 3*b + [0,.08,.57,1.03,1.55][j], 4.7, [.39,.18,.18,.12,.1][j])
        for j, note in enumerate(lines[k]):
            if j == 2 and b % 3 == 1:
                continue
            start = 3*b + ([.55,1.55,2.5] if k == 0 else [.1,1.6,2.6])[j]
            tone(note, start, 4.6, .26 if note > 70 else .32)
    dry = mix.copy()
    for _ in range(26):
        delay = rng.uniform(.04, 1.6)
        n = int(rate * delay)
        gain = rng.uniform(-.12,.12,2)*np.exp(-delay*2.2)
        # bloques para acotar la memoria en películas largas
        for i in range(0,len(mix)-n,rate*10):
            end = min(i+rate*10,len(mix)-n)
            mix[i+n:end+n] += dry[i:end]*gain
    del dry
    mix[-rate*2:] *= np.linspace(1,0,rate*2)[:,None]
    with wave.open(str(path), 'wb') as audio:
        audio.setparams((2, 2, rate, 0, 'NONE', 'NONE'))
        audio.writeframes((mix * 25200 / np.max(np.abs(mix))).astype('<i2').tobytes())


def landscape():
    """Un valle al amanecer. Cada loma tiene su propio perfil y profundidad."""
    rng = np.random.default_rng(7)
    y, x = np.mgrid[:H, :W].astype('f')
    sky = np.zeros((H, W, 3), 'f')
    for k, c in enumerate([(188,252,255),(212,231,189),(210,195,123)]):
        sky[:,:,k] = np.interp(y, [0,420,780], c)
    for w,h,a in [(14,40,4),(32,120,2),(85,400,1)]:
        layer = Image.fromarray(rng.standard_normal((h,w)).astype('f')).resize(SIZE, Image.Resampling.BICUBIC)
        sky += np.asarray(layer)[:,:,None] * a
    colors = [(212,164,125),(189,145,115),(146,126,101),(97,114,97),(55,94,83),(20,64,63),(11,47,49)]
    for i, color in enumerate(colors):
        ridge = 540 + i*63 - (x[0]/960-1)**2 * (136+10*i)
        ridge += (50 + i*7) * np.sin(x[0]/(203+11*i)+i*2.46)
        for size, scale in [(14,18),(60,6),(360,2),(W,1.3)]:
            ridge += np.interp(x[0],np.linspace(0,W,size),rng.normal(size=size)) * scale
        depth = (y - ridge[None,:])
        sky = np.where((depth>0)[:,:,None], np.array(color, 'f') + np.clip(depth[:,:,None]*.16,0,35), sky)
    # Reflejo del sol sobre el camino entre las lomas
    t = np.clip((y-747)/333,0,1)
    center = 956 + t * (125 + 335*np.sin(t*7.4-2.8))
    dist = np.abs(x-center)
    light = np.clip(1 + t**2 * 36 - dist,0,1) * (t>0) * (.5+.35*t)
    sky += (np.array([255,208,135]) - sky) * light[:,:,None]
    d = ((x-960)**2 + (y-520)**2)**.5
    sky += np.exp(-d[:,:,None]/280)*[110,76,37]
    sky += np.exp(-d[:,:,None]/103)*[90,95,66]
    sky[d < 47] = [255,255,238]
    sky += rng.normal(size=(H,W,1))*1.6
    return Image.fromarray(sky.clip(0,255).astype('uint8')).filter(ImageFilter.GaussianBlur(.65))

"""Make an Instagram Reel locally. Only avatars, costumes and our own story travel into the renderer."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

# The worker invokes Python with -I from an isolated job directory. Import
# the shared story contract from the installed scripts, never from the job.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from voices.make import read_story
from director import SETTING

FPS, RATE = 30, 48000
W, H = 1080, 1920
NAMES = dict(komugi="こむぎ", nukumo="ぬくも", momone="ももね", shizuku="しずく", ren="レン", marin="マリン")
CREDITS = "音声　VOICEVOX:四国めたん / VOICEVOX:九州そら / VOICEVOX:ずんだもん"
SIGNATURE = "これが、うちの会社。"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def plan(job, prepared, episode):
    script = read_story(prepared / "story.json")
    roster = read(job / "cast.json")
    if not isinstance(roster, list) or not 1 <= len(roster) <= 24:
        raise ValueError("Invalid input")
    # No seats, employee names, arbitrary commands or account data in story/caption.
    cast = [dict(avatar=m["avatar"], costume=m["costume"]) for m in roster]
    names = list(dict.fromkeys(NAMES[m["avatar"]] for m in cast))
    ticks = [0]
    speech = []
    for i in range(6):
        with wave.open(str(prepared / f"{i:02d}.wav"), "rb") as f:
            if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (24000, 1, 2):
                raise ValueError("Invalid voice")
            voice = np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(float) / 32768
        if not 1.5 <= len(voice) / 24000 <= 4 or np.max(abs(voice)) < .03:
            raise ValueError("Empty or overlong line")
        # Keep Ren's voice distinct from the narrator. Adjust the shot length
        # along with playback speed so the last syllable is never clipped.
        speaker = cast[1 if i == 4 and len(cast) > 1 else 0]
        speed = max(.82, len(voice) / (24000 * 4)) if i >= 4 and speaker["avatar"] == "ren" else 1.
        speech.append(np.interp(np.arange(0, len(voice), speed / 2), np.arange(len(voice)), voice))
        pause = [.21, .18, .19, .36, .27, .52][i]
        ticks.append(ticks[-1] + max(50, math.ceil((len(speech[-1]) / RATE + pause) * FPS)))
    beats = [t / FPS for t in ticks]
    spec = dict(scene=script["scene"], seed=episode+1, cast=cast, height=H, width=W,
                fps=FPS, beats=beats, ticks=ticks, lines=script["lines"])
    (job / "spec.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
    first = script["lines"][0].replace("\n", "")
    caption = f'{first}\n\n{script["caption"]}\n\n{SIGNATURE}\n\n舞台　{SETTING}\n出演　{"・".join(names)}\n{CREDITS}\n\n#姫路 #バーチャルオフィス #3Dアニメ'
    (job / "caption.txt").write_text(caption, encoding="utf-8")
    soundtrack(job, speech, beats, episode)


def soundtrack(job, speech, beats, episode):
    rng = np.random.default_rng(episode + 431)
    mix = np.zeros((round(beats[-1] * RATE), 2))
    tau = math.tau

    def add(at, sound, volume=1., pan=0.):
        offset = round(at * RATE)
        n = min(len(sound), len(mix)-offset)
        if n > 0:
            mix[offset:offset+n] += sound[:n, None]*volume*np.sqrt([1-pan, 1+pan])

    def tone(start, pitch, duration, gain, slide=0., pan=0.):
        t = np.arange(round(duration*RATE)) / RATE
        phase = tau*440*2**((pitch-69)/12)*t*(1 + .5*slide*t/duration)
        env = np.minimum(t*240, 1)*np.exp(-4.7*t/duration)*np.minimum(1, (duration-t)*80)
        add(start, env*(np.sin(phase)+.26*np.sin(phase*2.01)+.13*np.sin(phase*3)), gain, pan)

    # Six voiced beats with a varied original marimba/bass score and movement cues.
    root = 47 + episode % 5
    pulse = 60/(125+episode % 7 * 3)
    melody = np.array([12, 16, 19, 23, 21, 19, 16, 14])
    for j, at in enumerate(np.arange(0, beats[4], pulse)):
        chord = root + [0, -3, -5, -7][j//4 % 4]
        tone(at, chord-12, .35, .057)
        tone(at+.03, root+melody[(j+episode) % 8], .35, .035, pan=(-1)**j*.3)
        if j % 2 == 0:
            tone(at+.50*pulse, root+melody[(j+3) % 8], .24, .025, pan=.35)
            tone(at, 39, .16, .078, -.73)
        else:
            t = np.arange(4000)/RATE
            add(at, rng.normal(size=len(t))*np.exp(-52*t), .023, -.18)
    for i, (start, voice) in enumerate(zip(beats, speech)):
        rms = np.sqrt(np.mean(voice**2))
        signal = voice * np.clip(.131/rms, .4, 8)
        add(start+.055, np.tanh(signal*1.14), 1., -.08 if i == 4 else .08 if i == 5 else 0.)
        if i in [0, 2, 3, 4, 5]:
            t = np.arange(15840)/RATE
            r = np.convolve(rng.normal(size=len(t)), np.ones(19)/math.sqrt(19), "same")
            add(max(0, start-.18), r*np.sin(math.pi*t/.33)**2, .045)
            tone(start, [74, 71, 79, 83, 61, 47][i], .32, .058, -.51 if i > 3 else .02)
    for j, note in enumerate([23, 19, 12]):
        tone(beats[-1]-.45+.12*j, root+note, .19, .069)
    mix = np.tanh(mix*1.4)*.9
    mix[-3000:] *= np.linspace(1, 0, 3000)[:, None]
    with wave.open(str(job / "mix.wav"), "wb") as w:
        w.setparams((2, 2, RATE, len(mix), "NONE", ""))
        w.writeframes((mix*32767).astype("<i2").tobytes())


def subtitle(text, beat):
    layer = Image.new("RGBA", (W, 595))
    draw = ImageDraw.Draw(layer)
    lines = text.splitlines()
    if not 1 <= len(lines) <= 2:
        raise ValueError("Subtitle line count")
    font_path = Path(os.environ["WINDIR"]) / "Fonts/NotoSansJP-VF.ttf"
    for j, line in enumerate(lines):
        size = 132 if beat in (0, 5) else 111
        while size >= 52:
            font = ImageFont.truetype(str(font_path), size)
            font.set_variation_by_axes([900])
            if draw.textlength(line, font=font) <= 912:
                break
            size -= 4
        else:
            raise ValueError("Caption too long")
        color = "#fffef9"
        if j == len(lines)-1:
            color = ["#ffdf27", "#fffef8", "#7effed", "#ffdf27", "#ffbad9", "#ffdf27"][beat]
        y = 327 + (j-(len(lines)-1)/2)*141
        for dy, width, col in [(8, size//9, "#060721bf"), (0, size//11, "#0d112a")]:
            draw.text((525, y+dy), line, anchor="mm", font=font, fill=color,
                      stroke_width=width, stroke_fill=col)
    if beat in (4, 5):
        text = SETTING if beat == 4 else SIGNATURE
        label = ImageFont.truetype(str(font_path), 45 if beat == 4 else 49)
        label.set_variation_by_axes([850])
        half = max(230, math.ceil(draw.textlength(text, font=label)/2)+42)
        draw.rounded_rectangle((525-half, 490, 525+half, 572), radius=22, fill="#15172eee")
        draw.text((525, 528), text, "white", font=label, anchor="mm")
    return layer


def export(job, ffmpeg):
    spec = read(job / "spec.json")
    video = job / "reel.mp4"
    encoder = [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-n", "-f", "rawvideo",
               "-pixel_format", "rgb24", "-video_size", f"{W}x{H}", "-framerate", str(FPS),
               "-i", "pipe:0", "-i", str(job/"mix.wav"), "-vf",
               "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1",
               "-c:v", "libx264", "-threads", "5", "-preset", "veryfast", "-crf", "18",
               "-maxrate", "12M", "-bufsize", "18M", "-profile:v", "high", "-g", "60", "-bf", "0",
               "-flags", "+cgop", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
               "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart",
               "-use_editlist", "0", str(video)]
    ticks = spec["ticks"]
    with subprocess.Popen(encoder, stdin=subprocess.PIPE) as proc:
        for i, line in enumerate(spec["lines"]):
            panel = subtitle(line, i)
            for frame in range(ticks[i], ticks[i+1]):
                with Image.open(job/"frames"/f"{frame:04d}.jpg") as im:
                    if im.size != (W, H) or im.mode != "RGB":
                        raise ValueError("Invalid render")
                    if (frame-ticks[i]) % 15 == 0:
                        sample = np.asarray(im.resize((64, 96)))
                        if sample.std() < 5 or sample.mean() < 6:
                            raise ValueError("Missing scene")
                    rise = int(40 * max(0, 1-(frame-ticks[i])/5)**2)
                    im.paste(panel, (0, rise), panel)
                    proc.stdin.write(im.tobytes())
        proc.stdin.close()
        if proc.wait(timeout=40) or video.stat().st_size < 100000:
            raise ValueError("Encoding failed")
    subprocess.run([str(ffmpeg), "-v", "error", "-xerror", "-i", str(video),
                    "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"], check=True, timeout=75)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("step", choices=("plan", "export"))
    p.add_argument("--job", type=Path, required=True)
    p.add_argument("--prepared", type=Path)
    p.add_argument("--episode", type=int)
    p.add_argument("--ffmpeg", type=Path)
    a = p.parse_args()
    if a.step == "plan":
        if a.episode is None or a.episode < 0 or a.prepared is None:
            p.error("plan requires --prepared and a nonnegative --episode")
        plan(a.job, a.prepared, a.episode)
    else:
        export(a.job, a.ffmpeg)

"""Generate one six-shot office reel locally. No network or account access.

Requires Python 3.10+ and, for audio, the official Windows x64 VOICEVOX
Core 0.17.1 C SDK, ONNX Runtime 1.17.3, Open JTalk dictionary and 0/2.vvm.
Credit all voices in every post: VOICEVOX:四国めたん / VOICEVOX:九州そら / VOICEVOX:ずんだもん
See https://www.zunko.jp/con_ongen_kiyaku.html and https://voicevox.hiroshiba.jp/term/
"""

import argparse
import ctypes as c
import io
import json
import unicodedata
import wave
from contextlib import ExitStack
from pathlib import Path


THEMES = ("printer", "flight", "coffee", "clock", "wind")
BOOK = Path(__file__).resolve().with_name("stories.json")


def _valid_text(value):
    return (isinstance(value, str) and value.strip() and
            all(ch == "\n" or unicodedata.category(ch) not in {"Cc", "Cs", "Zl", "Zp"}
                for ch in value))


def episode(index, override=None):
    book = json.loads(BOOK.read_text(encoding="utf-8"))
    if len(book) != 21 or not 0 <= index < len(book):
        raise ValueError("Expected 21 episodes indexed 0 to 20")
    original = book[index]
    readings = original.pop("read", {})
    story = original if override is None else json.loads(override.read_text(encoding="utf-8-sig"))
    if (not isinstance(story, dict) or set(story) != {"theme", "title", "lines", "caption"}
            or story["theme"] not in THEMES or not _valid_text(story["title"])
            or not _valid_text(story["caption"]) or not isinstance(story["lines"], list)
            or len(story["lines"]) != 6):
        raise ValueError(f"Invalid story {index}")
    for line in story["lines"]:
        if not _valid_text(line):
            raise ValueError(f"Episode {index}, invalid subtitle")
        parts = line.split("\n")
        if len(parts) > 2 or any(not text.strip() or len(text) > 12 for text in parts):
            raise ValueError(f"Episode {index}, subtitle out of bounds: {line!r}")
    # A rewrite may keep only part of a story. Never speak a stale reading
    # when the actual subtitle changed, even if the line number is the same.
    spoken = [readings[str(i)] if str(i) in readings and s == original["lines"][i]
              else s.replace("\n", "") for i, s in enumerate(story["lines"])]
    return story, spoken


class Runtime(c.Structure):
    _fields_ = [("filename", c.c_char_p)]


class Init(c.Structure):
    _fields_ = [("mode", c.c_int32), ("threads", c.c_uint16)]


class Loading(c.Structure):
    _fields_ = [("on_existing", c.c_int32)]


class Options(c.Structure):
    _fields_ = [("upspeak", c.c_bool)]


class Speaker:
    """Tiny wrapper around the signed x64 C SDK. Load only from the supplied directory."""
    def __init__(self, assets, stack):
        core = assets / "c-sdk/voicevox_core-windows-x64-0.17.1/lib/voicevox_core.dll"
        ort = assets / "voicevox_onnxruntime-win-x64-1.17.3/lib/voicevox_onnxruntime.dll"
        dictionary = assets / "open_jtalk_dic_utf_8-1.11"
        lib = c.CDLL(str(core))
        ptr, txt, num = c.c_void_p, c.c_char_p, c.c_uint32
        out, length = c.POINTER(ptr), c.POINTER(c.c_size_t)

        def fn(name, args, result=c.c_int32):
            f = getattr(lib, "voicevox_" + name)
            f.argtypes = args
            f.restype = result
            return f

        self.error = fn("error_result_to_message", [c.c_int32], txt)
        runtime, jtalk, self.synth = ptr(), ptr(), ptr()
        self.check(fn("onnxruntime_load_once", [Runtime, out])(
            Runtime(str(ort).encode()), c.byref(runtime)))
        self.check(fn("open_jtalk_rc_new", [txt, out])(str(dictionary).encode(), c.byref(jtalk)))
        stack.callback(fn("open_jtalk_rc_delete", [ptr], None), jtalk)
        self.check(fn("synthesizer_new", [ptr, ptr, Init, out])(
            runtime, jtalk, Init(1, 3), c.byref(self.synth)))
        stack.callback(fn("synthesizer_delete", [ptr], None), self.synth)
        for model_name in ("0.vvm", "2.vvm"):
            model = ptr()
            self.check(fn("voice_model_file_open", [txt, out])(
                str(assets / model_name).encode(), c.byref(model)))
            try:
                self.check(fn("synthesizer_load_voice_model", [ptr, ptr, Loading])(
                    self.synth, model, Loading(0)))
            finally:
                fn("voice_model_file_delete", [ptr], None)(model)
        self.query = fn("synthesizer_create_audio_query", [ptr, txt, num, out])
        self.frame_length = fn("audio_query_frame_length", [txt, Options, length])
        self.render = fn("synthesizer_synthesis", [ptr, txt, num, Options, length, out])
        self.release_query = fn("string_free", [ptr], None)
        self.release_wav = fn("bytes_free", [ptr], None)

    def check(self, code):
        if code:
            raise RuntimeError(self.error(code).decode())

    def prepare(self, i, text):
        # Narrator, then one off-camera colleague and the office hero.
        style, speed, pitch, emphasis = (
            (2, 1.13, 0.023, 1.20), (2, 1.12, 0.003, 1.09),
            (2, 1.15, 0.012, 1.14), (2, 1.15, 0.033, 1.21),
            (16, 1.25, 0.0, 1.04), (7 if "！" in text else 3, 1.09, 0.026, 1.21),
        )[i]
        raw = c.c_void_p()
        self.check(self.query(self.synth, text.encode(), style, c.byref(raw)))
        try:
            query = json.loads(c.string_at(raw))
        finally:
            self.release_query(raw)
        query.update(pitchScale=pitch, intonationScale=emphasis, volumeScale=0.92,
                     prePhonemeLength=0.067, postPhonemeLength=0.105,
                     outputSamplingRate=24000, outputStereo=False)
        # In the 24 kHz talk models each acoustic frame is 256 samples.
        for _ in range(4):
            query["speedScale"] = speed
            data = json.dumps(query, ensure_ascii=False).encode()
            frames = c.c_size_t()
            self.check(self.frame_length(data, Options(True), c.byref(frames)))
            seconds = frames.value * 256 / 24000
            if 1.54 <= seconds <= 3.92:
                return style, data
            speed *= seconds / (1.66 if seconds < 1.54 else 3.76)
        raise ValueError(f"Cannot fit line {i} to 1.5 to 4 seconds")

    def speak(self, i, text):
        style, data = self.prepare(i, text)
        size, raw = c.c_size_t(), c.c_void_p()
        self.check(self.render(self.synth, data, style, Options(True), c.byref(size), c.byref(raw)))
        try:
            wav = c.string_at(raw, size.value)
        finally:
            self.release_wav(raw)
        with wave.open(io.BytesIO(wav), "rb") as f:
            duration = f.getnframes() / f.getframerate()
            if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (24000, 1, 2):
                raise ValueError("Expected signed 16-bit mono PCM at 24000 Hz")
            if not 1.5 <= duration <= 4:
                raise ValueError(f"Line {i} outside the duration limit: {duration}")
        return wav


def emit(index, out, speaker=None, override=None):
    story, spoken = episode(index, override)
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise ValueError(f"Expected an empty output directory: {out}")
    if speaker is not None:
        for i, text in enumerate(spoken):
            (out / f"{i:02}.wav").write_bytes(speaker.speak(i, text))
    (out / "story.json").write_text(json.dumps(story, ensure_ascii=False, indent=2) + "\n",
                                    encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="Produce one office story and six local voice clips")
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--episode", type=int, choices=range(21), required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--story", type=Path, help="Custom JSON with theme, title, lines and caption")
    parser.add_argument("--text-only", action="store_true")
    args = parser.parse_args()
    if not args.text_only and not args.assets:
        parser.error("--assets is required for voice synthesis")
    with ExitStack() as stack:
        speaker = None if args.text_only else Speaker(args.assets.resolve(), stack)
        emit(args.episode, args.out.resolve(), speaker, args.story)


if __name__ == "__main__":
    main()

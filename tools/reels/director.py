"""Only the fictional outline, character aliases and anonymous totals go to Codex CLI."""
import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

MODEL = "gpt-6.3-astra"
EFFORT = "medium"
ROOT = Path(__file__).resolve().parent
NAMES = dict(nukumo="ぬくも", komugi="こむぎ", momone="ももね", shizuku="しずく", ren="レン")
ENV = {"SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "APPDATA", "LOCALAPPDATA", "CODEX_HOME",
       "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "PATH", "TEMP", "TMP", "PATHEXT",
       "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "COMSPEC", "USERNAME"}
GUIDES = {
    "question": "冒頭は視聴者が答えを予想できる一問にする",
    "surprise": "予想外の大きさや速さを短い言葉で強調する",
    "dialogue": "投稿文をキャラ同士の会話のようにする",
    "scene": "絵の面白さが想像できる具体的な動きを一つ入れる",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def ask(cli, prompt, fields):
    if not cli.is_absolute() or not cli.is_file():
        raise ValueError("Missing CLI")
    schema = dict(type="object", properties=fields, required=list(fields), additionalProperties=False)
    env = {k: v for k, v in os.environ.items() if k.upper() in ENV}
    with tempfile.TemporaryDirectory(prefix="reel-codex-") as work:
        folder = Path(work)
        write(folder / "format.json", schema)
        cmd = [str(cli), "exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
               "--sandbox", "read-only", "--model", MODEL, "-c", f'model_reasoning_effort="{EFFORT}"',
               "--output-schema", str(folder / "format.json"), "--output-last-message", str(folder / "answer.json")]
        for tool in ("shell_tool", "shell_snapshot", "apps", "plugins", "hooks", "multi_agent",
                     "view_image", "image_generation"):
            cmd.extend(["--disable", tool])
        cmd.extend(["-c", "web_search='disabled'", "-c", "mcp_servers={}", "-"])
        run = subprocess.run(cmd, input=prompt.encode("utf-8"), env=env, cwd=folder,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=110)
        result = folder / "answer.json"
        if run.returncode or not result.is_file() or result.stat().st_size > 8192:
            raise ValueError("Codex unavailable")
        data = read(result)
        if not isinstance(data, dict) or data.keys() != fields.keys():
            raise ValueError("Unexpected response")
        for key, fmt in fields.items():
            if not isinstance(data[key], str) or ("enum" in fmt and data[key] not in fmt["enum"]):
                raise ValueError("Bad choice")
        return data


def safe(text, limit):
    # Only short Japanese dialogue. Reject links, handles, phone numbers and boilerplate.
    return (isinstance(text, str) and 1 <= len(text) <= limit and
            bool(re.search("[ぁ-んァ-ヿ一-龯]", text)) and
            re.fullmatch(r"[ぁ-んァ-ヿ一-龯々０-９0-9、。？！「」『』・…〜～ーっ 　!?（）％×]+", text)
            and not re.search(r"[0-9０-９]{5}|個人情報|パスワード|電話番号|アドレス|採用|求人|応募|株式会社|社員番号|番席|死ね|バカ|殺す", text))


def direct(job, cli, episode, analysis):
    cast = list(dict.fromkeys(NAMES[m["avatar"]] for m in read(job / "cast.json")))
    draft = read(ROOT / "voices/stories.json")[episode]
    guide = read(analysis)["guide"] if analysis and analysis.is_file() else "question"
    prompt = (
        "会社テスト用の短い架空の3Dコメディ。台本とInstagram原稿を日本語で演出してください。"
        "最後の2カットは必ずバーチャルオフィス。登場可能なキャラは" + "、".join(cast) + "。"
        "小物を使って実験する主役は一人だけ。登場人数には触れない。"
        "次の原案の設定と結末は保ち、冒頭の問いかけ（hook1とhook2で一文を自然に二分し各1〜11字）と"
        "次の一言（action1とaction2で自然に二分し各1〜11字）を映像に合うよう磨く。"
        "captionはオチを明かさず印象的な投稿文を25〜80字で書く。冒頭の問いをそのまま繰り返さない。"
        "実在の人や企業、地名、連絡先、宣伝、求人、危険な指示、誹謗中傷は一切不可。"
        "絵文字、タグ、改行、英字は禁止。ひらがな、カタカナ、漢字、数字、日本語の句読点、！？「」のみ。"
        "編集方針は" + GUIDES[guide] + "。物理の仮定を現実の事実として言わない。"
        "原案の6カットは " + json.dumps(draft["lines"], ensure_ascii=False))
    props = {k: {"type": "string"} for k in ("hook1", "hook2", "action1", "action2", "caption")}
    result = ask(cli, prompt, props)
    for key, val in result.items():
        if not safe(val, 100 if key == "caption" else 12):
            raise ValueError("Copy outside allowed form")
        if any(name in val and name not in cast for name in NAMES.values()):
            raise ValueError("Absent cast")
    draft["lines"][:2] = [result[k+"1"] + "\n" + result[k+"2"] for k in ("hook", "action")]
    if any(not safe(line.replace("\n", ""), 24) for line in draft["lines"][:2]):
        raise ValueError("Invalid joined copy")
    draft["caption"] = result["caption"]
    draft.pop("read", None)
    write(job / "story.json", draft)
    write(job / "direction.json", dict(model=MODEL, effort=EFFORT, guide=guide, episode=episode))


def analyse(job, cli):
    rows = read(job/"metrics.json")
    if not isinstance(rows, list) or not rows or len(rows) > 22:
        raise ValueError("No confirmed reels")
    samples = []
    book = read(ROOT / "voices/stories.json")
    for row in rows:
        n = row["episode"]
        if type(n) is not int or not -1 <= n <= 20:
            raise ValueError()
        sample = {"題材": book[n]["title"] if n >= 0 else "過去のリール（題材未確認）"}
        for key in ("likes", "comments", "reach", "shares", "saved", "ageHours"):
            v = row.get(key)
            if type(v) is int and 0 <= v < 10**10:
                sample[key] = v
        if len(sample) > 2:
            samples.append(sample)
    if not samples:
        raise ValueError("No usable data")
    prompt = ("架空のオフィスのリールについて公開後の時間差を考慮し、数字で分かる傾向と次の改善仮説を"
              "日本語の短い2文でsummaryに。成否や採用への効果を断定せず、欠測をゼロとみなさない。"
              "母数が少なければその旨も書く。次回試す方針をguideに一つ選ぶ。" +
              json.dumps(GUIDES, ensure_ascii=False) + "\n観測値\n" + json.dumps(samples, ensure_ascii=False))
    out = ask(cli, prompt, {"summary": {"type": "string"}, "guide": {"type": "string", "enum": list(GUIDES)}})
    if not 1 <= len(out["summary"]) <= 500:
        raise ValueError()
    write(job/"analysis.json", dict(**out, model=MODEL, effort=EFFORT, count=len(samples)))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("step", choices=["direct", "analyse"])
    p.add_argument("--cli", type=Path, required=True)
    p.add_argument("--job", type=Path, required=True)
    p.add_argument("--episode", type=int, choices=range(21))
    p.add_argument("--analysis", type=Path)
    args = p.parse_args()
    if args.step == "direct":
        direct(args.job, args.cli, args.episode, args.analysis)
    else:
        analyse(args.job, args.cli)

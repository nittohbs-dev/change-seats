"""Offline tests. Run with python -I -B tools/reels/test_director.py."""
from contextlib import ExitStack
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import director as d


def bubble_plan():
    """A soap bubble picks up a ring and floats away like Saturn."""
    parts = [
        dict(shape="sphere", color="#45CDFC", size=[.7, .7, .7], at=[0, 0, 0], rot=[0, 0, 0]),
        dict(shape="torus", color="#FFBE46", size=[1.1, .08, 1.1], at=[0, 0, 0], rot=[70, 0, -12]),
    ]
    shots = []
    for i, pose in enumerate(("reach", "surprise", "jump", "wave")):
        move = {"obj": 0, "from": [.9, .65 + i * .4, 0], "to": [.9, 1.05 + i * .4, 0],
                "scale": [.6 + i * .1, .7 + i * .1], "motion": "float", "spin": [0, 30, 10], "copies": 1}
        shots.append(dict(camera=[0, 1.5, 5], endCamera=[.3, 1.7, 4.7], target=[.3, 1.45, 0],
                          pose=pose, moves=[move]))
    return dict(title="泡の惑星", lines=["シャボン玉に\n輪っかを足したら？", "輪の中で泡が光る。",
                "空に浮かぶと\nまるで土星や！", "泡ごと宇宙へ\n飛び上がった！", "これで手洗い\n楽しくなるで！", "もう行列できてる。"],
                theme="大まじめな遊び心", payoff="泡の惑星を手洗い場で試すと順番待ちができる。", focus="冒頭の絵",
                caption="いつもの手洗いで生まれた小さな泡。輪っかをつけたらどこまで行く？",
                experiment="小さな物が変わる驚きでフォロー率を比較する。",
                scene=dict(sky=["#182148", "#8B57C7"], floor="#5899AF", air="sparkles",
                           objects=[dict(parts=parts)], shots=shots))


class DirectorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "slots"
        self.job = self.slot("20261217-1330")
        self.cli = Path(temp.name) / "does-not-exist"
        # Even a regression in the call path must never launch a real CLI.
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(d.subprocess, "run", side_effect=AssertionError("Not offline")))
        self.ask = stack.enter_context(patch.object(d, "ask", autospec=True))
        self.ask.side_effect = lambda *_: bubble_plan()
        self.private = dict(employeeName="架空の社員名", seatId=748293, accountId="852390134",
                            mediaId="389156482", username="not_for_prompt")
        d.write(self.job / "cast.json", [dict(avatar="nukumo", costume="chef", **self.private)])

    def slot(self, name):
        folder = self.root / name
        folder.mkdir(parents=True)
        return folder

    def history(self):
        confirmed = self.slot("20261217-1030")
        old = dict(title="消える階段", lines=["階段が消えたら？", "上がろう。", "消えた！",
                   "見えへんで！", "ほんでどうしたん？", "エレベーターで来た。"], **self.private)
        d.write(confirmed / "story.json", old)
        d.write(confirmed / "confirmed.json", dict(episode=0, videoSHA256="A"*64, **self.private))
        # Neither an abandoned script nor a preview with a stray receipt is a real publication.
        d.write(self.slot("20261216-1630") / "story.json", bubble_plan())
        preview = self.slot("preview-fake")
        d.write(preview / "story.json", bubble_plan())
        d.write(preview / "confirmed.json", dict(episode=2, videoSHA256="B"*64))
        d.write(preview / "analysis.json", dict(account=dict(followers=999)))
        fake = self.slot("20261217-10ab")
        d.write(fake / "story.json", bubble_plan())
        d.write(fake / "confirmed.json", dict(episode=3, videoSHA256="C"*64))
        d.write(fake / "analysis.json", dict(account=dict(followers=804)))
        d.write(self.slot("20261217-1750") / "analysis.json", dict(account=dict(followers=580)))
        previous = self.slot("20261217-0900")
        d.write(previous / "analysis.json", dict(account=dict(followers=71)))
        job = self.slot("20261217-1200")
        d.write(job / "metrics.json", [
            dict(episode=0, videoSHA256="a"*64, reach=80, follows=2, likes=4, ageHours=1,
                 saved=0, views=-1, shares=True, accountFollowers=74, **self.private),
            dict(episode=1, videoSHA256="A"*64, follows=800, accountFollowers=999),
            dict(episode=2, videoSHA256="B"*64, follows=900),
            dict(episode=0, videoSHA256="D"*64, likes=500),
        ])
        return job

    def assert_private(self):
        for call in self.ask.call_args_list:
            prompt = call.args[1]
            for value in (*self.private.values(), "A"*64, "a"*64, "B"*64):
                self.assertNotIn(str(value), prompt)

    def test_cold_start_and_solo_handoff(self):
        d.direct(self.job, self.cli, 1, self.root / "missing.json")
        self.ask.assert_called_once()
        _, prompt, schema = self.ask.call_args.args
        self.assertEqual(schema, d.PLAN)
        self.assertIn("兵庫県姫路市", prompt)
        self.assertIn("ヌクモの会社", prompt)
        self.assertEqual(len(d.VALUES), 7)
        for name, action in d.VALUES.items():
            self.assertIn(action, prompt)
            self.assertIn(name, schema["properties"]["theme"]["enum"])
        context = json.loads(prompt.split(d.BRIEF, 1)[1])
        self.assertEqual(context["hero"], "ぬくも")
        self.assertIsNone(context["coworker"])
        self.assertEqual(context["published"], [])
        self.assertEqual(context["lastMeasurement"], {})
        expected = bubble_plan()
        experiment = expected.pop("experiment")
        focus = expected.pop("focus")
        theme, payoff = expected.pop("theme"), expected.pop("payoff")
        self.assertEqual(d.read(self.job / "story.json"), expected)
        direction = d.read(self.job / "direction.json")
        self.assertEqual(direction["experiment"], experiment)
        self.assertEqual(direction["focus"], focus)
        self.assertEqual(direction["theme"], theme)
        self.assertEqual(direction["payoff"], payoff)
        self.assertEqual(direction["pastPosts"], 0)
        self.assert_private()

    def test_each_slot_calls_cli_and_failure_has_no_story_fallback(self):
        d.direct(self.job, self.cli, 1, None)
        later = self.slot("20261217-1630")
        d.write(later / "cast.json", [dict(avatar="komugi", costume="ninja")])
        self.ask.side_effect = ValueError("Codex unavailable")
        with self.assertRaisesRegex(ValueError, "Codex unavailable"):
            d.direct(later, self.cli, 2, None)
        self.assertEqual(self.ask.call_count, 2)
        context = json.loads(self.ask.call_args.args[1].split(d.BRIEF, 1)[1])
        self.assertEqual(context["hero"], "こむぎ")
        self.assertEqual(context["published"], [])
        self.assertFalse((later / "story.json").exists())
        self.assertFalse((later / "direction.json").exists())

    def test_only_confirmed_theme_is_reused_without_private_notes(self):
        job = self.history()
        note = self.root / "20261217-1030" / "direction.json"
        d.write(note, dict(theme="できる方法を考える", focus="伏線の回収", payoff="企画メモ", **self.private))
        sample = d.signals(job)["samples"][0]
        self.assertEqual(sample["theme"], "できる方法を考える")
        self.assertEqual(sample["focus"], "伏線の回収")
        self.assertEqual(d.analysis_context({"samples": [sample]})["samples"][0]["focus"], sample["focus"])
        self.assertNotIn("payoff", sample)
        self.assertEqual(d.analysis_context({"samples": [sample]})["samples"][0]["theme"], sample["theme"])
        d.direct(self.job, self.cli, 1, None)
        prompt = self.ask.call_args.args[1]
        self.assertNotIn("企画メモ", prompt)
        self.assert_private()
        note.write_text("{", encoding="utf-8")
        self.assertNotIn("theme", d.signals(job)["samples"][0])

    def test_dialogue_trims_orphan_quote_and_preserves_balanced_quotes(self):
        plan = bubble_plan()
        plan["lines"][-1] += "」"
        plan["lines"][1] = "「土星や！」"
        self.ask.side_effect = [plan]
        d.direct(self.job, self.cli, 1, None)
        lines = d.read(self.job / "story.json")["lines"]
        self.assertEqual(lines[-1], bubble_plan()["lines"][-1])
        self.assertEqual(lines[1], "「土星や！」")

    def test_reject_unusable_directing_notes_or_quotes(self):
        for key, value in [("theme", "その他"), ("payoff", " "), ("caption", "「閉じ忘れ")]:
            with self.subTest(key=key):
                plan = bubble_plan()
                plan[key] = value
                self.ask.side_effect = [plan]
                with self.assertRaises(ValueError):
                    d.direct(self.job, self.cli, 1, None)
                self.assertFalse((self.job / "story.json").exists())

    def test_only_attributable_metrics_guide_the_next_plan(self):
        measured = self.history()
        report = dict(summary="母数は少なく判断は保留。", experiment="異なる題材でフォロー率を比較。")
        self.ask.side_effect = [report, bubble_plan()]
        d.analyse(measured, self.cli)
        analysis = measured / "analysis.json"
        evidence = d.read(analysis)
        self.assertEqual(evidence["account"]["changeSinceLastSnapshot"], 3)
        self.assertEqual(evidence["account"]["followers"], 74)
        self.assertEqual(len(evidence["samples"]), 1)
        sample = evidence["samples"][0]
        self.assertEqual((sample["episode"], sample["title"]), (0, "消える階段"))
        self.assertEqual(sample["followsPer1000Reached"], 25)
        self.assertEqual(sample["savedPer1000Reached"], 0)
        for absent in ("shares", "views", "profile_visits", "mediaId", "accountId"):
            self.assertNotIn(absent, sample)
        d.direct(self.job, self.cli, 1, analysis)
        self.assertEqual([call.args[2] for call in self.ask.call_args_list], [d.REPORT, d.PLAN])
        context = json.loads(self.ask.call_args.args[1].split(d.BRIEF, 1)[1])
        self.assertEqual([p["title"] for p in context["published"]], ["消える階段"])
        self.assertEqual(context["lastMeasurement"]["experiment"], report["experiment"])
        self.assertEqual(context["lastMeasurement"]["samples"], [sample])
        self.assertEqual(d.read(self.job / "story.json")["title"], "泡の惑星")
        self.assert_private()

    def test_analysis_cache_does_not_forward_untrusted_nested_metadata(self):
        measured = self.history()
        evidence = d.signals(measured)
        self.assertEqual(evidence["asOfJST"], "20261217-1200")
        cache = {**evidence, "summary": "数値はまだ少ない。", "experiment": "別の題材と比較。"}
        extra = {**self.private, "metadata": {"nested": self.private}}
        cache["account"] = {**evidence["account"], **extra}
        cache["samples"] = [{**row, **extra} for row in evidence["samples"]]
        analysis = measured / "analysis.json"
        d.write(analysis, cache)
        d.direct(self.job, self.cli, 1, analysis)
        context = json.loads(self.ask.call_args.args[1].split(d.BRIEF, 1)[1])
        self.assert_private()
        self.assertEqual(context["lastMeasurement"]["account"], evidence["account"])
        self.assertEqual(context["lastMeasurement"]["samples"], evidence["samples"])

    def test_changes_use_latest_matching_snapshot_and_only_shared_counts(self):
        first = self.history()
        snapshot = d.signals(first)
        self.assertNotIn("comparison", snapshot["samples"][0])
        base = snapshot["samples"][0]
        old = dict(base, views=11, comments=1, shares=0, profile_visits=5, **self.private)
        d.write(first / "analysis.json", dict(snapshot, samples=[old]))
        later = self.root / "20261217-1750"
        d.write(later / "metrics.json", [
            dict(episode=0, videoSHA256="A"*64, ageHours=7, views=91, reach=123,
                 comments=1, saved=2, shares=1, likes=3, follows=0, profile_visits=8)])
        result = d.signals(later)
        expected = dict(previousJST=first.name, previousAgeHours=1,
                        changes=dict(views=80, reach=43, saved=2, shares=1, likes=-1,
                                     comments=0, follows=-2, profile_visits=3))
        self.assertEqual(result["samples"][0]["comparison"], expected)
        self.assertEqual(d.analysis_context(result)["samples"][0]["comparison"], expected)
        job = self.slot("20261218-0900")
        d.write(later / "analysis.json", result)
        d.write(job / "metrics.json", [
            dict(episode=0, videoSHA256="A"*64, ageHours=22, saved=0, shares=True,
                 views=200, reach=-1, likes="3")])
        recent = d.signals(job)["samples"][0]
        self.assertEqual(recent["comparison"], dict(previousJST=later.name, previousAgeHours=7,
                                                    changes=dict(saved=-2, views=109)))

    def test_comparison_skips_other_stories_bad_ages_and_invalid_history(self):
        first = self.history()
        base = d.signals(first)["samples"][0]
        for key, value in (("episode", 9), ("title", "別の題名"), ("hook", "別の始まり"),
                           ("ending", "別の結末"), ("ageHours", 12), ("ageHours", -1),
                           ("ageHours", None), ("ageHours", True)):
            with self.subTest(field=key, value=value):
                prior = dict(base, likes=0, ageHours=0)
                if value is None:
                    del prior[key]
                else:
                    prior[key] = value
                d.write(self.root / "20261217-0900" / "analysis.json",
                        dict(asOfJST="20261217-0900", samples=[prior]))
                self.assertNotIn("comparison", d.signals(first)["samples"][0])
        for folder in ("20261217-1750", "preview-fake", "20261217-10ab", first.name):
            d.write(self.root / folder / "analysis.json", dict(asOfJST=folder, samples=[base]))
        (self.root / "20261217-0900" / "analysis.json").write_text("{", encoding="utf-8")
        self.assertNotIn("comparison", d.signals(first)["samples"][0])

    def test_valid_older_snapshot_survives_a_broken_report_but_requires_current_age(self):
        first = self.history()
        d.write(first / "analysis.json", d.signals(first))
        (self.root / "20261217-1750" / "analysis.json").write_text("{", encoding="utf-8")
        today = self.slot("20261218-0900")
        row = dict(episode=0, videoSHA256="A"*64, likes=8)
        d.write(today / "metrics.json", [row])
        self.assertNotIn("comparison", d.signals(today)["samples"][0])
        d.write(today / "metrics.json", [dict(row, ageHours=22)])
        self.assertEqual(d.signals(today)["samples"][0]["comparison"],
                         dict(previousJST=first.name, previousAgeHours=1, changes=dict(likes=4)))

    def test_changes_in_cached_analysis_do_not_leak_metadata_to_next_script(self):
        job = self.history()
        report = d.signals(job)
        report["samples"][0]["focus"] = self.private["employeeName"]
        report["samples"][0]["comparison"] = dict(
            previousJST="20261217-0900", previousAgeHours=0,
            changes=dict(views=True, shares={"private": self.private}, likes=-1,
                         comments="3", saved=0, **self.private), **self.private)
        d.write(job / "analysis.json", report)
        d.direct(self.job, self.cli, 1, job / "analysis.json")
        context = json.loads(self.ask.call_args.args[1].split(d.BRIEF, 1)[1])
        actual = context["lastMeasurement"]["samples"][0]["comparison"]
        self.assertEqual(actual, dict(previousJST="20261217-0900", previousAgeHours=0,
                                      changes=dict(likes=-1, saved=0)))
        self.assert_private()

    def test_unbound_rows_do_not_trigger_analysis(self):
        job = self.history()
        d.write(job / "metrics.json", [dict(episode=2, videoSHA256="A"*64, reach=500)])
        with self.assertRaises(ValueError):
            d.analyse(job, self.cli)
        self.ask.assert_not_called()
        self.assertFalse((job / "analysis.json").exists())

    def test_verified_pilot_with_zero_reach_has_no_rate(self):
        pilot = dict(videoSHA256="F"*64, title="紙の塔",
                     lines=["どこまで届く？", "一枚。", "二枚。", "空まで！", "届いた？", "届きすぎたわ。"])
        d.write(self.root.parent / "original-reel.json", pilot)
        job = self.slot("20261217-0900")
        d.write(job / "metrics.json", [
            dict(episode=-1, videoSHA256="F"*64, reach=0, saved=0, follows=0, accountFollowers=33),
            dict(episode=0, videoSHA256="F"*64, reach=199, follows=47),
        ])
        evidence = d.signals(job)
        self.assertEqual(evidence["account"], {"followers": 33})
        self.assertEqual(len(evidence["samples"]), 1)
        sample = evidence["samples"][0]
        self.assertEqual((sample["episode"], sample["title"], sample["reach"]), (-1, "紙の塔", 0))
        self.assertNotIn("followsPer1000Reached", sample)
        self.assertNotIn("savedPer1000Reached", sample)

    def test_generation_failure_has_no_fallback_script(self):
        self.ask.side_effect = ValueError("Offline")
        with self.assertRaises(ValueError):
            d.direct(self.job, self.cli, 0, None)
        self.assertFalse((self.job / "story.json").exists())
        self.assertFalse((self.job / "direction.json").exists())

    def test_repeated_title_hook_or_ending_cannot_be_republished(self):
        self.history()
        for key, value in (("title", "消える階段！"), (0, "階段が\n消えたら！"),
                           (5, "エレベーターで来たで。")):
            with self.subTest(key=key):
                plan = bubble_plan()
                if key == "title":
                    plan[key] = value
                else:
                    plan["lines"][key] = value
                self.ask.side_effect = [plan]
                with self.assertRaises(ValueError):
                    d.direct(self.job, self.cli, 1, None)
                self.assertFalse((self.job / "story.json").exists())

    def test_unsafe_or_oversized_scenes_are_rejected_before_handoff(self):
        for case in ("remote", "code", "bad_color", "object_index", "bad_count", "camera",
                     "nonfinite", "bounds", "parts", "copies", "five_shots", "overlong", "split", "absent"):
            with self.subTest(case=case):
                plan = bubble_plan()
                scene = plan["scene"]
                group = scene["objects"][0]
                part = group["parts"][0]
                shot = scene["shots"][0]
                move = shot["moves"][0]
                if case == "remote":
                    part["texture"] = {"url": "https://example.invalid/model"}
                elif case == "code":
                    move["script"] = "alert(0)"
                elif case == "bad_color":
                    part["color"] = "https://example.invalid"
                elif case == "object_index":
                    move["obj"] = 1
                elif case == "bad_count":
                    move["copies"] = True
                elif case == "camera":
                    shot["endCamera"][2] = 1
                elif case == "nonfinite":
                    move["spin"][0] = float("nan")
                elif case == "bounds":
                    part["size"][1] = 100000
                elif case == "parts":
                    group["parts"] *= 6
                    scene["objects"] *= 4
                elif case == "copies":
                    group["parts"] *= 6
                    move["copies"] = 12
                elif case == "five_shots":
                    scene["shots"].append(shot)
                elif case == "overlong":
                    plan["lines"][3] = "あ"*13
                elif case == "split":
                    plan["lines"][3] = "パスワ\nードを教えて！"
                elif case == "absent":
                    plan["lines"][3] = "ももねが来たよ！"
                self.ask.side_effect = [plan]
                with self.assertRaises(ValueError):
                    d.direct(self.job, self.cli, 1, None)
                self.assertFalse((self.job / "story.json").exists())


if __name__ == "__main__":
    unittest.main()

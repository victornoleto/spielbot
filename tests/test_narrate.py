"""Unit tests of toolkit/narrate/narrate.py. Run: python3 -m unittest discover tests"""
import sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "toolkit" / "narrate"))
import narrate


def project(script: str) -> Path:
    d = Path(tempfile.mkdtemp())
    (d / "script.md").write_text(script)
    return d


class Scenes(unittest.TestCase):
    def test_each_scene_gets_its_own_phrases(self):
        p = project("### a\n\n- **Kind:** app\n\n```narration\nOne.\n\nTwo  words.\n```\n\n### b\n\n```narration\nThree.\n```\n")
        self.assertEqual(narrate.scenes(p), {"a": ["One.", "Two words."], "b": ["Three."]})

    def test_scene_without_narration_is_an_error_naming_it(self):
        p = project("### a\n\n- **Kind:** app\n\n### b\n\n```narration\nHello.\n```\n")
        with self.assertRaises(SystemExit) as e:
            narrate.scenes(p)
        self.assertIn("### a", str(e.exception))
        self.assertNotIn("### b", str(e.exception))


class Respell(unittest.TestCase):
    def test_a_key_matches_the_start_of_a_word_and_keeps_the_rest(self):
        self.assertEqual(narrate.respell("Two GIFs, one gif.", {"GIF": "jif"})[0], "Two jifs, one jif.")

    def test_a_respelling_of_two_words_keeps_the_index_of_each_script_word(self):
        spoken, index = narrate.respell("Restart nginx now", {"nginx": "engine x"})
        self.assertEqual(spoken, "Restart engine x now")
        self.assertEqual(index, [0, 1, 3])


    def test_a_key_matches_whole_words_only(self):
        self.assertEqual(narrate.respell("A idade do id e os IDs.", {"id": "ái-dí"})[0], "A idade do ái-dí e os ái-dís.")

    def test_a_key_of_several_words_respells_them_together_and_keeps_one_index_per_script_word(self):
        spoken, index = narrate.respell("Com FOR UPDATE SKIP LOCKED, pronto.", {"SKIP LOCKED": "squíp lóqued", "FOR UPDATE": "fór âp-dêit"})
        self.assertEqual(spoken, "Com fór âp-dêit squíp lóqued, pronto.")
        self.assertEqual(index, [0, 1, 2, 3, 4, 5])

    def test_the_lexicon_of_the_language_respells_common_english_terms(self):
        lex = narrate.lexicon("pt-BR")
        self.assertEqual(narrate.respell("As queries da fila de CO.", lex)[0], "As cuíris da fila de cê-ó.")
        self.assertEqual(narrate.lexicon("pt-PT"), lex)
        self.assertEqual(narrate.lexicon("xx-YY"), {})


class WordStarts(unittest.TestCase):
    def test_uses_the_engine_times_when_it_timed_every_spoken_word(self):
        spoken, index = narrate.respell("Restart nginx now", {"nginx": "engine x"})
        self.assertEqual(narrate.word_starts("Restart nginx now", spoken, 2.0, [0.0, 0.5, 0.9, 1.4], index), [0.0, 0.5, 1.4])

    def test_shares_the_phrase_by_word_length_when_the_engine_times_do_not_match(self):
        self.assertEqual(narrate.word_starts("ab cdef gh", "ab cdef gh", 8.0, [0.0], [0, 1, 2]), [0.0, 2.0, 6.0])


class Captions(unittest.TestCase):
    def test_a_long_phrase_splits_at_a_comma_and_each_chunk_starts_on_its_first_word(self):
        phrase = "First we open the page, then we type the name"
        out = narrate.captions(phrase, 10.0, 16.0, [i * 0.5 for i in range(10)])
        self.assertEqual([c["text"] for c in out], ["First we open the page,", "then we type the name"])
        self.assertEqual([(c["start"], c["end"]) for c in out], [(10.0, 12.5), (12.5, 16.0)])


def clip(seconds: float, starts: list[float]) -> tuple[bytes, list[float]]:
    return b"\0\0" * int(narrate.RATE_HZ * seconds), starts


class Assemble(unittest.TestCase):
    def test_phrases_follow_each_other_after_the_pause_and_words_are_in_scene_time(self):
        pcm, timing = narrate.assemble(["One two.", "Three."], [clip(1.0, [0.0, 0.5]), clip(0.5, [0.0])], 0.7, [])
        self.assertEqual([(p["start"], p["end"], p["words"]) for p in timing["phrases"]], [(0.0, 1.0, [0.0, 0.5]), (1.7, 2.2, [1.7])])
        self.assertEqual(timing["duration"], 2.2)
        self.assertEqual(len(pcm), int(narrate.RATE_HZ * 2.2) * 2)

    def test_the_pause_stretches_until_the_beat_of_the_previous_phrase_fits(self):
        _, timing = narrate.assemble(["One.", "Two."], [clip(1.0, [0.0]), clip(1.0, [0.0])], 0.7, [3.0, 0.5])
        self.assertEqual(timing["phrases"][1]["start"], 3.6)


class Synth(unittest.IsolatedAsyncioTestCase):
    async def test_a_phrase_already_generated_is_read_from_the_cache(self):
        calls = []

        async def speak(phrase, voice, rate):
            calls.append(phrase)
            return b"\1\0" * 10, [0.0]

        cache = Path(tempfile.mkdtemp())
        first = await narrate.synth(cache, "edge", speak, "Hello.", "v", "+0%")
        again = await narrate.synth(cache, "edge", speak, "Hello.", "v", "+0%")
        other = await narrate.synth(cache, "edge", speak, "Hello.", "another-voice", "+0%")
        self.assertEqual(first, again)
        self.assertEqual(first, other)
        self.assertEqual(len(calls), 2)

    async def test_fresh_generates_again(self):
        calls = []

        async def speak(phrase, voice, rate):
            calls.append(phrase)
            return b"\1\0" * 10, [0.0]

        cache = Path(tempfile.mkdtemp())
        await narrate.synth(cache, "edge", speak, "Hello.", "v", "+0%")
        await narrate.synth(cache, "edge", speak, "Hello.", "v", "+0%", fresh=True)
        self.assertEqual(len(calls), 2)


class ElevenBody(unittest.TestCase):
    def test_the_rate_becomes_the_voice_speed(self):
        self.assertEqual(narrate.eleven_body("Hi.", "-10%")["voice_settings"], {"speed": 0.9})
        self.assertNotIn("voice_settings", narrate.eleven_body("Hi.", "+0%"))
        self.assertEqual(narrate.eleven_body("Hi.", "+50%")["voice_settings"], {"speed": 1.2})


if __name__ == "__main__":
    unittest.main()

"""Test dei controlli del worker FLUX: python3 -m unittest discover -s flux-worker"""

import os
import tempfile
import unittest

from validation import (
    MAX_IMAGE_PIXELS,
    MAX_PROMPT_CHARS,
    MAX_REFERENCE_IMAGES,
    ValidationError,
    body_size_status,
    check_image_pixels,
    is_loopback_bind,
    lock_owned_by,
    make_lock_owner,
    ollama_runner_listed,
    parse_gpu_usage,
    parse_max_body_bytes,
    parse_ollama_url,
    parse_port,
    parse_positive_int,
    parse_positive_number,
    plan_lora,
    resolve_lora_path,
    select_lora,
    token_matches,
    validate_batch,
    validate_guidance,
    validate_prompt,
    validate_reference_counts,
    validate_resolution,
    validate_seed,
    validate_side,
    validate_steps,
)


class LoraNameTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lora_dir = os.path.join(self.tmp.name, "loras")
        os.mkdir(self.lora_dir)

    def tearDown(self):
        self.tmp.cleanup()

    def test_valid_name_stays_inside(self):
        path = resolve_lora_path("style_v5.1-final", self.lora_dir)
        self.assertEqual(path, os.path.realpath(os.path.join(self.lora_dir, "style_v5.1-final.safetensors")))

    def test_traversal_and_separators_rejected(self):
        for name in ["../secret", "..\\secret", "a/b", "/etc/passwd", "a\x00b", "", "x y", "name;rm", "a" * 129]:
            with self.subTest(name=name):
                with self.assertRaises(ValidationError):
                    resolve_lora_path(name, self.lora_dir)

    def test_symlink_escape_rejected(self):
        outside = os.path.join(self.tmp.name, "outside.safetensors")
        open(outside, "w").close()
        os.symlink(outside, os.path.join(self.lora_dir, "link.safetensors"))
        with self.assertRaises(ValidationError):
            resolve_lora_path("link", self.lora_dir)


class ReferencePathTest(unittest.TestCase):
    def test_paths_always_refused(self):
        # Reference images travel as base64 only: the worker never opens a file named by the client.
        for paths in [["ref.png"], ["/etc/passwd"], ["../x.png"]]:
            with self.subTest(paths=paths):
                with self.assertRaises(ValidationError):
                    validate_reference_counts([], paths)


class LimitsTest(unittest.TestCase):
    def test_sides(self):
        for ok in [256, 576, 720, 768, 1024, 1280]:
            self.assertEqual(validate_side(ok, "width"), ok)
        for bad in [0, 64, 255, 1281, 1296, 1536, 2048, 1000, -16, True, 768.0, "768"]:
            with self.subTest(value=bad):
                with self.assertRaises(ValidationError):
                    validate_side(bad, "width")

    def test_steps(self):
        self.assertEqual(validate_steps(18), 18)
        self.assertEqual(validate_steps(32), 32)
        for bad in [0, 33, 50, 1000, -1, True]:
            with self.subTest(value=bad):
                with self.assertRaises(ValidationError):
                    validate_steps(bad)

    def test_batch_guidance_prompt(self):
        self.assertEqual(validate_batch(1), 1)
        for bad in [0, 2, 8, True]:
            with self.assertRaises(ValidationError):
                validate_batch(bad)
        self.assertEqual(validate_guidance(3.5), 3.5)
        self.assertEqual(validate_guidance(8), 8.0)
        for bad in [8.5, 100, -1, True]:
            with self.assertRaises(ValidationError):
                validate_guidance(bad)
        self.assertEqual(validate_prompt("a castle"), "a castle")
        self.assertEqual(MAX_PROMPT_CHARS, 12000)
        self.assertEqual(validate_prompt("x" * 12000), "x" * 12000)
        for bad in ["", "   ", "x" * 12001]:
            with self.assertRaises(ValidationError):
                validate_prompt(bad)

    def test_resolution_area(self):
        # The sizes Living Table asks for: scene, map, portrait/item, standee.
        for w, h in [(1280, 720), (1280, 768), (768, 768), (576, 1024)]:
            validate_resolution(w, h)
        for w, h in [(1280, 1280), (1280, 784), (1024, 1024)]:
            with self.subTest(size=(w, h)):
                with self.assertRaises(ValidationError):
                    validate_resolution(w, h)

    def test_seed(self):
        for ok in [None, 0, 1, 2**31 - 1]:
            self.assertEqual(validate_seed(ok), ok)
        for bad in [-1, 2**31, True, 1.5, "7"]:
            with self.subTest(seed=bad):
                with self.assertRaises(ValidationError):
                    validate_seed(bad)

    def test_reference_counts(self):
        self.assertEqual(MAX_REFERENCE_IMAGES, 3)
        validate_reference_counts(["a"] * MAX_REFERENCE_IMAGES, [])
        with self.assertRaises(ValidationError):
            validate_reference_counts(["a"] * (MAX_REFERENCE_IMAGES + 1), [])
        with self.assertRaises(ValidationError):
            validate_reference_counts(["x" * (12 * 1024 * 1024 + 1)], [])


class TokenTest(unittest.TestCase):
    def test_no_token_configured_allows_all(self):
        self.assertTrue(token_matches(None, ""))

    def test_token_compare(self):
        self.assertTrue(token_matches("Bearer s3cret-token", "s3cret-token"))
        for header in [None, "", "s3cret-token", "Bearer wrong", "Bearer s3cret-tokenX", "Basic s3cret-token", "bearer s3cret-token"]:
            with self.subTest(header=header):
                self.assertFalse(token_matches(header, "s3cret-token"))


class BodySizeTest(unittest.TestCase):
    def test_max_body_from_env(self):
        self.assertEqual(parse_max_body_bytes(None), 64 * 1024 * 1024)
        self.assertEqual(parse_max_body_bytes("8"), 8 * 1024 * 1024)
        self.assertEqual(parse_max_body_bytes("0.5"), 512 * 1024)
        for bad in ["", "abc", "0", "-3", "nan", "inf"]:
            with self.subTest(raw=bad):
                self.assertEqual(parse_max_body_bytes(bad), 64 * 1024 * 1024)

    def test_content_length_checked_before_reading(self):
        limit = 1024
        self.assertIsNone(body_size_status("POST", "1024", limit))
        self.assertIsNone(body_size_status("GET", None, limit))
        self.assertIsNone(body_size_status("HEAD", None, limit))
        self.assertEqual(body_size_status("POST", None, limit), 411)
        self.assertEqual(body_size_status("post", "", limit), 411)
        self.assertEqual(body_size_status("POST", "1025", limit), 413)
        self.assertEqual(body_size_status("PUT", "99999999999999999999", limit), 413)
        for bad in ["-1", "1e3", "12abc", "0x10"]:
            with self.subTest(value=bad):
                self.assertEqual(body_size_status("POST", bad, limit), 400)


class ImagePixelsTest(unittest.TestCase):
    def test_pixel_ceiling(self):
        check_image_pixels(1536, 1536)
        check_image_pixels(MAX_IMAGE_PIXELS, 1)
        for w, h in [(12000, 12000), (MAX_IMAGE_PIXELS + 1, 1), (0, 10), (10, -1)]:
            with self.subTest(size=(w, h)):
                with self.assertRaises(ValidationError):
                    check_image_pixels(w, h)


class BindAddressTest(unittest.TestCase):
    def test_loopback(self):
        for addr in ["127.0.0.1", "127.0.0.2", "::1", "[::1]", "localhost", " LOCALHOST "]:
            with self.subTest(addr=addr):
                self.assertTrue(is_loopback_bind(addr))
        for addr in ["0.0.0.0", "::", "", "100.64.0.1", "192.168.1.10", "gpu-node.local"]:
            with self.subTest(addr=addr):
                self.assertFalse(is_loopback_bind(addr))


class EnvTest(unittest.TestCase):
    def test_positive_number(self):
        self.assertEqual(parse_positive_number(None, 120), 120)
        self.assertEqual(parse_positive_number("45", 120), 45)
        self.assertEqual(parse_positive_number(" 2.5 ", 120), 2.5)
        for bad in ["", "abc", "0", "-3", "nan", "inf"]:
            with self.subTest(raw=bad):
                self.assertEqual(parse_positive_number(bad, 220), 220)

    def test_int_and_port(self):
        self.assertEqual(parse_positive_int("16", 32), 16)
        for bad in [None, "", "0", "-4", "1.5", "x"]:
            self.assertEqual(parse_positive_int(bad, 32), 32)
        self.assertEqual(parse_port(None, 11436), 11436)
        self.assertEqual(parse_port("3950", 11436), 3950)
        for bad in ["0", "65536", "port", "-1"]:
            self.assertEqual(parse_port(bad, 11436), 11436)

    def test_ollama_url(self):
        default = "http://127.0.0.1:11434"
        self.assertEqual(parse_ollama_url(None, default), default)
        self.assertEqual(parse_ollama_url("http://127.0.0.1:11500/", default), "http://127.0.0.1:11500")
        self.assertEqual(parse_ollama_url("", default), "")
        self.assertEqual(parse_ollama_url("   ", default), "")
        for bad in ["file:///etc/passwd", "127.0.0.1:11434", "ftp://x"]:
            with self.subTest(raw=bad):
                with self.assertRaises(ValueError):
                    parse_ollama_url(bad, default)


class GpuLockTest(unittest.TestCase):
    def test_owner(self):
        owner = make_lock_owner(4242, "ab12")
        self.assertEqual(owner, "living-table-4242-ab12")
        self.assertTrue(lock_owned_by(owner, 4242))

    def test_other_jobs_are_not_ours(self):
        for content in [None, "", "living-table-42-ab12", "living-table-424-x", "training-job 4242", "living-table-4242"]:
            with self.subTest(content=content):
                self.assertFalse(lock_owned_by(content, 4242))


class LoraChoiceTest(unittest.TestCase):
    def test_select(self):
        self.assertEqual(select_lora(False, None, "style"), "style")
        self.assertIsNone(select_lora(False, None, ""))
        self.assertIsNone(select_lora(True, None, "style"))
        self.assertIsNone(select_lora(True, "", "style"))
        self.assertEqual(select_lora(True, "other", "style"), "other")

    def test_plan(self):
        # (warm, loaded, requested, default) -> (load, restart, use_lora)
        cases = [
            ((False, None, None, ""), (None, False, False)),
            ((False, None, None, "style"), ("style", False, False)),
            ((True, "style", None, "style"), ("style", False, False)),
            ((True, None, None, "style"), (None, False, False)),
            ((True, "style", "style", "style"), ("style", False, True)),
            ((False, None, "style", ""), ("style", False, True)),
            ((True, "style", "other", "style"), ("other", True, True)),
            ((True, None, "style", ""), ("style", True, True)),
        ]
        for args, expected in cases:
            with self.subTest(args=args):
                self.assertEqual(plan_lora(*args), expected)


class ProbeParsingTest(unittest.TestCase):
    def test_ollama_runner(self):
        self.assertTrue(ollama_runner_listed(["llama-server.exe            1234 Console    1    812,000 K"]))
        self.assertTrue(ollama_runner_listed(["/usr/lib/ollama/llama-server --model x"]))
        self.assertTrue(ollama_runner_listed(["/usr/local/bin/ollama runner --model /models/blob"]))
        self.assertTrue(ollama_runner_listed(["bash", "/opt/ollama/ollama_llama_server --port 1"]))
        for lines in [
            [],
            ["INFO: No tasks are running which match the specified criteria."],
            ["/usr/local/bin/ollama serve"],
            ["python server.py --serve"],
            ["vim llama-server.txt"],
        ]:
            with self.subTest(lines=lines):
                self.assertFalse(ollama_runner_listed(lines))

    def test_gpu_usage(self):
        self.assertEqual(parse_gpu_usage("812, 3\n"), (812, 3))
        self.assertEqual(parse_gpu_usage("812, 3\n9000, 97\n"), (9000, 97))
        for bad in ["", "n/a", "812, [N/A]", "1,2,3"]:
            with self.subTest(text=bad):
                with self.assertRaises(ValueError):
                    parse_gpu_usage(bad)


if __name__ == "__main__":
    unittest.main()

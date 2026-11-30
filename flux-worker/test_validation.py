"""Test dei controlli del worker FLUX: python3 -m unittest discover -s flux-worker"""

import os
import tempfile
import unittest

from validation import (
    MAX_IMAGE_PIXELS,
    MAX_REFERENCE_IMAGES,
    ValidationError,
    body_size_status,
    check_image_pixels,
    is_loopback_bind,
    parse_max_body_bytes,
    resolve_lora_path,
    resolve_reference_path,
    token_matches,
    validate_batch,
    validate_guidance,
    validate_prompt,
    validate_reference_counts,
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
    def test_disabled_without_directory(self):
        with self.assertRaises(ValidationError):
            resolve_reference_path("ref.png", "")

    def test_inside_and_outside(self):
        with tempfile.TemporaryDirectory() as tmp:
            ref_dir = os.path.join(tmp, "refs")
            os.mkdir(ref_dir)
            self.assertEqual(
                resolve_reference_path("hero.png", ref_dir), os.path.realpath(os.path.join(ref_dir, "hero.png"))
            )
            for bad in ["../x.png", "/etc/passwd", os.path.join(tmp, "x.png"), ref_dir, ""]:
                with self.subTest(path=bad):
                    with self.assertRaises(ValidationError):
                        resolve_reference_path(bad, ref_dir)


class LimitsTest(unittest.TestCase):
    def test_sides(self):
        for ok in [256, 576, 720, 768, 1024, 1280, 1536]:
            self.assertEqual(validate_side(ok, "width"), ok)
        for bad in [0, 255, 1537, 1544, 2048, 1000, -16, True, 768.0, "768"]:
            with self.subTest(value=bad):
                with self.assertRaises(ValidationError):
                    validate_side(bad, "width")

    def test_steps(self):
        self.assertEqual(validate_steps(18), 18)
        self.assertEqual(validate_steps(50), 50)
        for bad in [0, 51, 1000, -1, True]:
            with self.subTest(value=bad):
                with self.assertRaises(ValidationError):
                    validate_steps(bad)

    def test_batch_guidance_prompt(self):
        self.assertEqual(validate_batch(1), 1)
        for bad in [0, 2, 8, True]:
            with self.assertRaises(ValidationError):
                validate_batch(bad)
        self.assertEqual(validate_guidance(3.5), 3.5)
        with self.assertRaises(ValidationError):
            validate_guidance(100)
        self.assertEqual(validate_prompt("a castle"), "a castle")
        for bad in ["", "   ", "x" * 4001]:
            with self.assertRaises(ValidationError):
                validate_prompt(bad)

    def test_reference_counts(self):
        validate_reference_counts(["a"] * MAX_REFERENCE_IMAGES, [])
        with self.assertRaises(ValidationError):
            validate_reference_counts(["a"] * MAX_REFERENCE_IMAGES, ["b"])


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


if __name__ == "__main__":
    unittest.main()

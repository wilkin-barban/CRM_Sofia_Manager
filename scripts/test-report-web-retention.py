"""Unit coverage for read-only CRM retention policy and lock boundaries."""
import fcntl
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

R = runpy.run_path(str(Path(__file__).with_name("report-web-retention.py")))
A, B, C = ("sha256:" + char * 64 for char in "abc")
HASH = "1" * 64


class RetentionTest(unittest.TestCase):
    def test_aliases_do_not_count_as_distinct_image(self):
        report = R["classify"](A, A, A, {A}, {"asados-web:latest": A, "crm-sofia-web:historical": A})
        self.assertEqual(report["retention_blockers"], ["no_distinct_rollback_image"])
        self.assertEqual(len(report["images"]), 1)
        self.assertEqual(len(report["images"][0]["aliases"]), 2)
        self.assertFalse(report["deletion_enabled"])

    def test_absent_recorded_target_is_still_protected(self):
        report = R["classify"](A, A, B, {A, C}, {"crm-sofia-web:other": C})
        self.assertEqual(report["retention_blockers"], ["alternate_image_missing"])
        self.assertEqual(report["protected_ids"], [A, B, C])
        self.assertEqual(report["deletion_candidates"], [])

    def test_after_rollback_protect_both_versions(self):
        report = R["classify"](B, A, B, {A, B, C}, {})
        self.assertEqual(report["retention_blockers"], [])
        self.assertEqual(report["protected_ids"], [A, B])

    def test_alias_scope_and_conflict(self):
        present, aliases = R["parse_inventory"](
            f"other\tprod\t{C}\nasados-web\tlatest\t{A}\n<none>\t<none>\t{B}")
        self.assertEqual(present, {A, B, C})
        self.assertEqual(aliases, {"asados-web:latest": A})
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            R["parse_inventory"](f"asados-web\tlatest\t{A}\nasados-web\tlatest\t{B}")

    def test_resolved_compose_is_passed_on_stdin_only(self):
        calls = []

        def run(*args, **kw):
            calls.append((args, kw))
            return '{"synthetic":"value$$here"}' if len(calls) == 1 else f"web {HASH}"

        self.assertEqual(R["resolved_hash"](Path("/crm"), "project", "/private.json", run), HASH)
        self.assertEqual(calls[0][0][-3:], ("config", "--format", "json"))
        self.assertEqual(calls[1][0][-5:], ("--file", "-", "config", "--hash", "web"))
        self.assertEqual(calls[1][1]["input_text"], '{"synthetic":"value$$here"}')

    def test_existing_lock_is_shared_and_not_created_or_truncated(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            lock = root / "deploy.lock"
            with self.assertRaises(FileNotFoundError), R["state_lock"](root):
                pass
            self.assertFalse(lock.exists())
            lock.touch(mode=0o600)
            lock.write_text("marker")
            with lock.open() as f:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError), R["state_lock"](root):
                    pass
            with R["state_lock"](root), R["state_lock"](root):
                self.assertEqual(lock.read_text(), "marker")

    def test_unverified_active_config_is_rejected(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "deploy.lock").touch(mode=0o600)
            bundle = root / "bundle-test"
            config = str(bundle / "candidate-compose.json")
            fixture = {"candidate_image_id": A, "current_image_id": B,
                       "bundle_dir": str(bundle), "rollback_compose_path": str(bundle / "rollback-compose.json")}
            env = R["collect"].__globals__
            with patch.dict(env, {
                "read_safe_state_file": lambda _: b"x",
                "parse_v2_release_env": lambda _: {"BUNDLE_DIR": str(bundle)},
                "validate_v2_bundle_state": lambda *a, **kw: fixture,
                "snapshot": lambda *a: ("c" * 64, A, config, HASH, ("net",)),
                "resolved_hash": lambda *a: "2" * 64,
            }):
                with self.assertRaisesRegex(ValueError, "active configuration"):
                    R["collect"](root, root, "crm")


if __name__ == "__main__":
    unittest.main()

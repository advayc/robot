"""Short, live checks that need no trial archives or rendering software."""

import unittest
from importlib import import_module
from pathlib import Path

import mujoco as mj
import numpy as np

from .reports import GAMES, GYM
from .run import play
from .search.extension import SEED, pairs

HERE = Path(__file__).resolve().parent


class ControllerTests(unittest.TestCase):
    def test_basketball_decode(self):
        """Timing values reuse six zero entries of the follow-through and recovery row."""
        for policy, expanded in (
            ("policies.basketball", "reference.basketball"),
            ("variants.basketball", "variants.basketball_readable"),
        ):
            short = import_module("tiny." + policy)
            ref = import_module("tiny." + expanded)
            np.testing.assert_array_equal(short.W[:2], ref.WEIGHTS)
            np.testing.assert_array_equal(short.J, ref.WINDUP_START_MS)
            np.testing.assert_array_equal(short.D, [131, 53, 105] * 2)
            np.testing.assert_array_equal(short.T[:14], ref.FOLLOW_THROUGH)
            np.testing.assert_array_equal(short.T[14:], ref.REST)
            self.assertTrue(np.all(short.J > 200))
            self.assertTrue(np.all(short.T < 2))

    def test_shuttle_damping(self):
        """Separate spin about the cork from tumbling, even between solver steps."""
        from . import badminton as game

        m = game.make()
        d = mj.MjData(m)
        sid = m.body("sports_shuttle").id
        basis = np.empty(9)
        d.qvel[35:38] = [4, 3, 0]
        # Leave cached world transforms stale on purpose. The new rotation takes
        # local +Z to world +X and local +X to world -Z.
        d.qpos[39:43] = [2**-0.5, 0, 2**-0.5, 0]
        game.drag(d, sid, basis)
        base = d.xfrc_applied[sid].copy()
        np.testing.assert_allclose(base, [-0.02, -0.015, 0, 0, 0, -0.045 * 0.015], atol=1e-15)
        d.qvel[38:41] = [2, -3, 4]
        game.drag(d, sid, basis)
        damping = d.xfrc_applied[sid] - base
        rate = game.SPIN_DRAG + game.TRANSVERSE_DRAG * 5
        np.testing.assert_allclose(
            damping, [0, 0, 0, -4 * game.SPIN_DRAG, 3 * rate, 2 * rate], atol=1e-15
        )
        self.assertLess(damping[3:] @ [4, -3, -2], 0)

    def test_shuttle_turnover(self):
        """The filmed return used to tumble repeatedly before reaching the ground."""
        record = play("badminton")["metrics"]
        self.assertTrue(record["stable_flight"])
        self.assertEqual(record["flight"]["extra_flips"], 0)
        self.assertLess(record["flight"]["settled_within_10deg_s"], 0.2)
        self.assertLess(record["flight"]["max_deviation_after_200ms_deg"], 10)

    def test_opening_plays(self):
        """Play each opening from scratch and compare with the expanded source."""
        for name in GAMES + GYM:
            with self.subTest(task=name):
                compact = play(name)
                expanded = play(name, source=HERE / "reference" / f"{name}.py")
                self.assertEqual(compact, expanded)
                metrics = compact["metrics"]
                self.assertTrue(metrics["passed"])
                if name in GYM:
                    self.assertTrue(metrics["held"])
                else:
                    passive = play(name, passive=True)
                    self.assertEqual(passive["case"], compact["case"])
                    self.assertFalse(passive["metrics"]["passed"])

    def test_extended_plays(self):
        """The filmed stress cases expose a quality loss even though the ball lands in."""
        for name, index in (("basketball", 0), ("badminton", 5)):
            with self.subTest(task=name):
                task = import_module(f"tiny.{name}")
                adjusted = import_module(f"tiny.variants.{name}").f
                expanded = import_module(f"tiny.variants.{name}_readable").f
                standard, harder = pairs(name, index + 1, SEED)[index]
                model = task.make(standard) if name == "basketball" else task.make()
                baseline = task.run(model, standard)
                self.assertTrue(baseline["passed"])
                self.assertEqual(baseline, task.run(model, standard, policy=adjusted))
                if name == "basketball":
                    model = task.make(harder)
                prior = task.run(model, harder)
                result = task.run(model, harder, policy=adjusted)
                self.assertEqual(result, task.run(model, harder, policy=expanded))
                self.assertFalse(prior["passed"])
                self.assertTrue(result["passed"])
                self.assertLess(result["center_error"], prior["center_error"])
                if name == "basketball":
                    self.assertTrue(prior["made"] and not prior["clean"])
                    self.assertTrue(result["clean"] and result["overhand"])
                else:
                    self.assertTrue(prior["returned"])
                    self.assertGreater(prior["limit_excess"], 0)
                    self.assertLessEqual(result["limit_excess"], 0)


if __name__ == "__main__":
    unittest.main()

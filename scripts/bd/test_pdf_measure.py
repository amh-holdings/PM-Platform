"""Tests for pdf_measure.py against a drawing built here with known answers.

Run: python3 scripts/bd/test_pdf_measure.py
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fitz  # noqa: E402
import pdf_measure  # noqa: E402

SCALE = 75.0  # 1" = 75'
K = SCALE / 72.0  # feet per point


def drawing(with_layers=True, scale_text='SCALE: 1" = 75\'-0"'):
    doc = fitz.open()
    page = doc.new_page(width=2592, height=1728)
    oc = (lambda name: doc.add_ocg(name)) if with_layers else (lambda name: 0)
    fence, modules, road, note = oc("Base|Fence"), oc("Base|Modules"), oc("Base|Road"), oc("Title|G-TTLB")
    # Fence: a 400 x 300 pt rectangle drawn as dashes 10 pt long with 6 pt gaps.
    corners = [(500, 400), (900, 400), (900, 700), (500, 700), (500, 400)]
    for (x0, y0), (x1, y1) in zip(corners, corners[1:]):
        length = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
        ux, uy = (x1 - x0) / length, (y1 - y0) / length
        t = 0.0
        while t < length:
            e = min(length, t + 10)
            page.draw_line((x0 + ux * t, y0 + uy * t), (x0 + ux * e, y0 + uy * e), width=0.5, oc=fence)
            t = e + 6
    # 24 modules, each drawn twice (fill and outline) to test duplicate removal.
    for i in range(24):
        r = fitz.Rect(520 + (i % 12) * 12, 420 + (i // 12) * 30, 520 + (i % 12) * 12 + 3.3, 420 + (i // 12) * 30 + 6.9)
        page.draw_rect(r, width=0.5, oc=modules)
        page.draw_rect(r, width=0.5, fill=(0, 0, 0), oc=modules)
    # Road: a strip 600 pt long and 14 pt wide (about 625 x 14.6 ft), two edges plus hatch.
    page.draw_line((300, 1000), (900, 1000), width=0.6, oc=road)
    page.draw_line((300, 1014), (900, 1014), width=0.6, oc=road)
    x = 301.0
    while x < 899:
        page.draw_line((x, 1001), (x + 2, 1013), width=0.3, oc=road)
        x += 1.5
    page.draw_rect(fitz.Rect(2000, 1500, 2550, 1700), width=1, oc=note)
    if scale_text:
        page.insert_text((2010, 1600), scale_text, fontsize=10)
    return doc.tobytes()


class MeasureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = pdf_measure.measure_pdf(drawing())
        cls.page = cls.result["pages"][0]

    def layer(self, name):
        return [s for s in self.page["shapes"] if s["layer"].endswith(name)]

    def test_scale_from_title_block(self):
        self.assertEqual(self.result["status"], "measured")
        self.assertEqual(self.page["scale_ft_per_in"], 75.0)

    def test_dashed_fence_is_one_closed_loop(self):
        fence = self.layer("|Fence")
        self.assertEqual(len(fence), 1)
        self.assertEqual(fence[0]["kind"], "area")
        expected = 2 * (400 + 300) * K  # 1,458.3 ft
        self.assertAlmostEqual(fence[0]["length"], expected, delta=expected * 0.01)

    def test_modules_counted_once_each(self):
        mods = self.layer("|Modules")
        self.assertEqual(len(mods), 24)
        info = [l for l in self.page["layers"] if l["name"].endswith("|Modules")][0]
        self.assertEqual(info["duplicates_removed"], 24)

    def test_hatched_road_measured_as_area(self):
        road = self.layer("|Road")
        self.assertEqual(len(road), 1)
        self.assertTrue(road[0].get("hatched"))
        width = road[0]["width_ft"]
        centerline = road[0]["area"] / width
        self.assertAlmostEqual(centerline, 600 * K, delta=600 * K * 0.08)
        self.assertAlmostEqual(width, 14 * K, delta=4)

    def test_no_layers(self):
        r = pdf_measure.measure_pdf(drawing(with_layers=False))
        self.assertEqual(r["status"], "no_layers")

    def test_no_scale(self):
        r = pdf_measure.measure_pdf(drawing(scale_text=""))
        self.assertEqual(r["status"], "no_scale")

    def test_scale_patterns(self):
        self.assertEqual(pdf_measure.find_scales('SCALE: 1" = 40\'')[0]["ft_per_in"], 40.0)
        self.assertEqual(pdf_measure.find_scales("SCALE 1:600")[0]["ft_per_in"], 50.0)
        self.assertEqual(pdf_measure.find_scales('1/8" = 1\'-0"')[0]["ft_per_in"], 8.0)
        ranked = pdf_measure.find_scales('DETAIL 1" = 10\'\nSCALE: 1" = 75\'-0"')
        self.assertEqual(ranked[0]["ft_per_in"], 75.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)

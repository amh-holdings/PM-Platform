# PDF takeoff: what real civil plan sets actually contain

Investigated against `20260511_SS_IFP_Civil_Rev2.pdf` - a 24-sheet Issued-For-Permit
civil set for Sweet Spring Solar, plotted from Autodesk Civil 3D 2024. Cross-checked
against the Hexagon site plan and the client KML package for the same site.

## What is recoverable

| Finding | Detail |
|---|---|
| Sheets are vector, not scanned | 23 of 24 sheets. 17k-122k draw operations each. Only C0.04 ("produced by others") is empty |
| Geometry extracts cleanly | 7,000-89,000 paths per sheet with exact coordinates |
| Scale comes from the plot transform | One dominant ctm scale factor per sheet: 0.06 pt per model unit, used by 89,002 of ~89,020 paths on C8.01. 72 / 0.06 = 1200 model units per inch; model units are inches, so 1" = 100' |
| Some quantities are printed as text | Drainage sheets C8.01/C8.02 label each area: `DA-01 4.79 AC`, `DA-02 4.60 AC`, and so on. Directly extractable |
| Measured areas track printed ones | Drainage polygons measure 4.94 and 4.50 AC against printed 4.79 and 4.60 AC |

## What is not recoverable

| Finding | Consequence |
|---|---|
| No scale text in the text layer | `SCALE: 1" = 100'` is plotted as outlined graphics. Regex over text finds nothing on any of the 24 sheets |
| No scale bar tick labels | Unlike the Hexagon sheet, where `Feet 0 200 400` was live text and gave a perfect linear fit |
| No state plane grid labels | Despite the sheet stating the datum is NAD83 (NA2011) Virginia State Grid, no northing/easting labels exist as text. The sheet cannot be georeferenced from its own contents |
| **Geometry is fragmented** | No closed polygon in the 40-400 acre range exists on any sheet, though the property is 117.79 acres. Parcel boundaries, fence lines and roads are drawn as many separate segments, not single polylines |

## Two false positives worth remembering

Both produced confident, plausible, wrong answers. Both are the same mistake: searching a
large candidate set for whatever best matches a target value.

1. **Fence by length.** On the Hexagon sheet, path 446 measured 3,192.9 ft against the
   KML fence of 3,202.5 LF - 0.30% apart. Checking its footprint showed the width matched
   within 3% but the height was 53% off. Different feature entirely.
2. **Drainage areas by area.** Searching ~89,000 paths for "closest to 4.79 acres" found
   matches to within 0.0% under a scale hypothesis that is physically impossible (1" =
   1200' would put 8 miles on a 36" sheet). With that many candidates, a near-exact match
   to any target is guaranteed by chance.

Rule that follows: **never identify a feature by matching a single measurement.** Identity
must come from the user's click or from containment/attribute evidence.

## The design this implies

Not "the app finds the fence." Instead:

1. **Scale**: derived from the plot transform and presented for one-click confirmation.
   No manual two-point calibration in the normal case. This matters because the estimator
   named scaling as the part of the job he hates.
2. **Selection**: the estimator clicks a line and it snaps to the exact CAD geometry
   rather than a hand-traced approximation.
3. **Chaining**: because civil geometry is fragmented, multi-select is mandatory, not a
   nicety. Clicking successive segments accumulates a running total.
4. **Fallback**: freehand trace for scanned sheets, and manual entry for anything read off
   a table.

Accuracy comes from measuring the engineer's own linework. Identity comes from the
estimator. Neither is guessed.

## Still unverified

The plot transform gives 1" = 100' with high confidence, but has not been checked against
a known dimension on this set, because no single extractable feature has a known length.
The confirmation step in the UI covers this: the estimator sees the detected scale and a
measured reference before any quantity is committed.

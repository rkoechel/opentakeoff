# MeasureSquare 8 PC Verification Checklist (Synthetic Sample DXF)

This guide is for Ryan or Deployment to verify the MeasureSquare DXF export profile (`profile: "measuresquare"`) on a Windows PC running **MeasureSquare 8 Commercial** before enabling automated bundle/SharePoint export in PR3.

Sample file (100% synthetic, no customer data): `demo/measuresquare-synthetic-sample.dxf`

## Expected Geometry in the Sample File

- **Units:** Feet (`$INSUNITS = 2`, DXF R2000 `AC1015`)
- **Scale check bar (`OT-SCALE-REF`):** `20'-0"` horizontal bar with end ticks below the rooms
- **101 LOBBY (`OT-FLR-LVT-1` + `OT-HOLE-LVT-1`):** `30' × 20'` = **600 SF** gross, `6' × 4'` = **24 SF** centered column island hole → **576 SF** net, **100 LF** outer perimeter
- **102 CORRIDOR (`OT-FLR-CPT-1`):** Concave L-shaped room (`40' × 10'` + `10' × 20'`) = **600 SF**, **140 LF** perimeter
- **103 OFFICE (`OT-FLR-TBD`):** `15' × 12'` = **180 SF**, **54 LF** perimeter (Finish TBD)
- **Base run (`OT-BASE-RB-1`):** **100 LF** open polyline around 101 LOBBY
- **Clean outlines (`OT-ROOMS-CLEAN`):** 4 closed `LWPOLYLINE` rings (all 3 room outer rings + the 1 column hole)
- **Room labels (`OT-LABELS`):** `101 LOBBY`, `102 CORRIDOR`, `103 OFFICE` placed at visual centers (inside outer rings, outside the column hole)
- **Notes (`OT-NOTES`):** Sheet header plus `SCALE UNCONFIRMED — VERIFY BEFORE ESTIMATING` (sample is exported in draft / unconfirmed-scale mode)

## Steps in MeasureSquare 8 Commercial

1. **Open / Import the DXF**
   - In MeasureSquare 8 Commercial, click **Import Plan** (or **Import CAD**) and select `demo/measuresquare-synthetic-sample.dxf`.
   - In the **Image Preview** window, check **Save CAD file with the project**.
   - Record whether MeasureSquare opens the DXF cleanly with zero errors or warnings.

2. **Confirm Scale and Units**
   - In Image Preview (or on the drawing canvas after import), use MeasureSquare's **Ruler** tool between the two end ticks of the `20'-0" SCALE CHECK` bar on `OT-SCALE-REF`.
   - Confirm the measured distance reads **20'-0"**.
   - Note whether `$INSUNITS = 2` (feet) auto-scales without manual unit override, or whether MeasureSquare assumes inches (in which case we should default to `units: "in"`, `$INSUNITS = 1` in PR2/PR3).

3. **Confirm Layer Toggling**
   - Open **Layers** (Image Preview top-left Layers icon, or right-click the imported plan → **Layers**).
   - Confirm all 9 layers appear and toggle on/off individually:
     - `OT-FLR-LVT-1`, `OT-HOLE-LVT-1`, `OT-FLR-CPT-1`, `OT-FLR-TBD`, `OT-BASE-RB-1`
     - `OT-ROOMS-CLEAN`, `OT-LABELS`, `OT-SCALE-REF`, `OT-NOTES`
   - Confirm `SCALE UNCONFIRMED — VERIFY BEFORE ESTIMATING` is readable on `OT-NOTES` and does not overlap any room.

4. **Confirm Closed Rooms and Label Placement**
   - Visually confirm all 3 rooms and the column hole in 101 LOBBY are closed, crisp outlines with no stray linework.
   - Confirm `101 LOBBY` sits inside the lobby and clear of the centered column island, and `102 CORRIDOR` sits inside the L-shape (not in the outside notch).

5. **Confirm Auto-Takeoff / Room Creation Behavior**
   - Turn off every layer except `OT-ROOMS-CLEAN` and `OT-LABELS`.
   - Test MeasureSquare's **Auto Takeoff** button (and check if the installed build has a direct **DXF Auto Takeoff** / CAD-to-rooms action, plus **Image IntelliSense / Align on Path** snapping).
   - Record:
     - Does Auto Takeoff create editable rooms automatically for `101 LOBBY` (with the column cutout), `102 CORRIDOR` (L-shape), and `103 OFFICE`?
     - Do the room names populate from `OT-LABELS`?
     - Do the resulting room areas match **576 SF**, **600 SF**, and **180 SF**?
     - If DXF remains a snap underlay rather than direct editable rooms, note whether that workflow is fast enough or whether to proceed with the gated clean-room `.fez` spike.

## Pass / Follow-Up Criteria

- **Pass:** File imports cleanly, `20'-0"` bar measures `20'-0"`, all 9 layers toggle, rooms are closed and clean, and Auto Takeoff or IntelliSense snapping produces accurate room areas.
- **Record for PR2/PR3:**
  - Preferred default unit (`ft` vs `in`).
  - Installed MeasureSquare 8 Commercial build number.
  - Export one blank/sample **MeasureSquare Excel File** from *Project Items → Import/Export* (zero customer data) so PR2 encodes the exact Row-1 header comments for FLOOR360's installed build.

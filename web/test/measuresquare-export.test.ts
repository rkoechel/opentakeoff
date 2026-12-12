// MeasureSquare 8 export bundle (measuresquare-export.ts) — synthetic round-trip
// tests verifying zip structure, per-sheet *_msq.dxf presence & units, OOXML
// products_measuresquare.xlsx workbook/sheets/comments, rooms_summary.csv
// reconciliation against computeShapeMetrics, draft/unconfirmed-scale stamps,
// FINISH-TBD handling, AI base_gross_unadjusted flags, and NTS sheet skipping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import {
  buildMeasureSquareBundle,
  buildMeasureSquareProductXlsx,
  buildMeasureSquareRoomsCsv,
  MSQ_PRODUCT_SHEET_ORDER,
  MSQ_PRODUCT_TEMPLATE,
  ROOMS_SUMMARY_HEADERS,
  type MeasureSquareProjectInput,
} from "../src/lib/measuresquare-export.ts";
import { DXF_STAMP, SCALE_UNCONFIRMED_STAMP } from "../src/lib/dxf.ts";
import { computeShapeMetrics } from "../src/lib/shapeMetrics.js";

function unescapeXml(s: string): string {
  return s
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function parseWorkbookSheets(xml: string): string[] {
  const names: string[] = [];
  for (const m of xml.matchAll(/<sheet\s+name="([^"]+)"/g)) {
    names.push(unescapeXml(m[1]));
  }
  return names;
}

function parseWorksheetCells(xml: string): Map<string, string | number> {
  const cells = new Map<string, string | number>();
  for (const m of xml.matchAll(/<c\s+r="([A-Z]+\d+)"(?:\s+t="inlineStr")?>([\s\S]*?)<\/c>/g)) {
    const ref = m[1];
    const body = m[2];
    const vMatch = body.match(/<v>([^<]*)<\/v>/);
    if (vMatch) {
      cells.set(ref, Number(vMatch[1]));
      continue;
    }
    const tMatch = body.match(/<t(?:\s+xml:space="preserve")?>([\s\S]*?)<\/t>/);
    if (tMatch) cells.set(ref, unescapeXml(tMatch[1]));
  }
  return cells;
}

function parseCommentsXml(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<comment\s+ref="([A-Z]+\d+)"[^>]*>[\s\S]*?<t>([\s\S]*?)<\/t>[\s\S]*?<\/comment>/g)) {
    out.set(m[1], unescapeXml(m[2]));
  }
  return out;
}

function parseCsvRows(csv: string): Record<string, string>[] {
  const lines = csv.trimEnd().split("\n");
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === ",") {
        out.push(cur); cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };
  const headers = parseLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => { rec[h] = cols[i] ?? ""; });
    return rec;
  });
}

function syntheticProject(overrides: Partial<MeasureSquareProjectInput> = {}): MeasureSquareProjectInput {
  return {
    project_name: "Synthetic Clinic",
    status: "draft",
    nts_sheets: ["SYNTH-NTS.pdf#1"],
    sheet_levels: {
      "SYNTH-A101.pdf#1": "Level 1",
      "SYNTH-A102.pdf#1": "Level 2",
    },
    sheets: [
      {
        sheet_id: "SYNTH-A101.pdf#1",
        label: "A-101",
        dims: { w: 3000, h: 2000 },
        upp: 0.05, // 150 ft × 100 ft
        scale_confirmed: false,
        status: "draft",
      },
      {
        sheet_id: "SYNTH-A102.pdf#1",
        label: "A-102",
        dims: { w: 3000, h: 2000 },
        upp: 0.05,
        scale_confirmed: true,
        status: "approved",
      },
      {
        sheet_id: "SYNTH-NTS.pdf#1",
        label: "A-001",
        dims: { w: 3000, h: 2000 },
        upp: 0,
      },
    ],
    conditions: [
      {
        id: "c-cpt",
        finish_tag: "CPT-1",
        name: "Broadloom & Carpet",
        color: "#2b6cb0",
        waste_pct: 10,
        roll_setup: { material: "carpet", roll_width_ft: 12, roll_length_ft: 150, repeat_in: 18, price_unit: "sy" },
        spec: { trade: "Carpet" },
      },
      {
        id: "c-lvt",
        finish_tag: "LVT-1",
        name: "Porcelain <Tile> \"12x24\"",
        color: "#38a169",
        waste_pct: 7.5,
        tile_setup: { tile_w_in: 12, tile_l_in: 24, box_sf: 16 },
        spec: { trade: "Resilient" },
      },
      {
        id: "c-rb",
        finish_tag: "RB-1",
        name: "4\" Rubber Base",
        measure_role: "linear",
        color: "#d69e2e",
        height_ft: 0.33,
        waste_pct: 5,
        spec: { trade: "Base" },
      },
      {
        id: "c-tr",
        finish_tag: "TR-1",
        name: "Door Transition",
        measure_role: "count",
        color: "#805ad5",
        spec: { trade: "Transitions" },
      },
      {
        id: "c-epx",
        finish_tag: "EPX-1",
        name: "Epoxy Floor",
        measure_role: "floor_area",
        color: "#718096",
        waste_pct: 3,
      },
      {
        id: "c-tbd",
        finish_tag: "FINISH-TBD",
        name: "Finish TBD",
        finishStatus: "tbd",
        color: "#8a8f98",
      },
    ],
    shapes: [
      {
        id: "r-lobby",
        sheet_id: "SYNTH-A101.pdf#1",
        condition_id: "c-lvt",
        measure_role: "floor_area",
        label: "101 LOBBY",
        // 30×20 = 600 SF gross, 6×4 = 24 SF hole → 576 SF net, 100 + 20 = 120 LF total perimeter (outer + hole)
        verts_norm: [[0.10, 0.10], [0.30, 0.10], [0.30, 0.30], [0.10, 0.30]],
        verts_norm_holes: [[[0.18, 0.18], [0.22, 0.18], [0.22, 0.22], [0.18, 0.22]]],
        origin: { actor: "agent", method: "auto_rooms", confidence: 0.94, reviewed: false },
      },
      {
        id: "r-lobby-deduct",
        sheet_id: "SYNTH-A101.pdf#1",
        condition_id: "c-lvt",
        measure_role: "deduct",
        cuts_shape_id: "r-lobby",
        verts_norm: [[0.18, 0.18], [0.22, 0.18], [0.22, 0.22], [0.18, 0.22]],
      },
      {
        id: "r-office-tbd",
        sheet_id: "SYNTH-A101.pdf#1",
        condition_id: "c-tbd",
        measure_role: "floor_area",
        label: "102 OFFICE",
        finishStatus: "tbd",
        // 15×12 = 180 SF, 54 LF perimeter
        verts_norm: [[15 / 150, 45 / 100], [30 / 150, 45 / 100], [30 / 150, 57 / 100], [15 / 150, 57 / 100]],
        origin: { actor: "agent", method: "auto_rooms", confidence: 0.72, reviewed: false },
      },
      {
        id: "b-lobby-ai",
        sheet_id: "SYNTH-A101.pdf#1",
        condition_id: "c-rb",
        measure_role: "linear",
        // 100 LF gross perimeter
        verts_norm: [[0.10, 0.10], [0.30, 0.10], [0.30, 0.30], [0.10, 0.30], [0.10, 0.10]],
        origin: { actor: "agent", method: "derive_base", derived: true, confidence: 0.9, reviewed: false },
      },
      {
        id: "r-suite-l2",
        sheet_id: "SYNTH-A102.pdf#1",
        condition_id: "c-cpt",
        measure_role: "floor_area",
        label: "201 SUITE",
        // 40×25 = 1000 SF, 130 LF perimeter
        verts_norm: [[0.10, 0.10], [0.10 + 40 / 150, 0.10], [0.10 + 40 / 150, 0.35], [0.10, 0.35]],
        origin: { actor: "human", reviewed: true },
      },
      {
        id: "b-suite-manual",
        sheet_id: "SYNTH-A102.pdf#1",
        condition_id: "c-rb",
        measure_role: "linear",
        // 40 LF manual base run
        verts_norm: [[0.10, 0.10], [0.10 + 40 / 150, 0.10]],
        origin: { actor: "human", reviewed: true },
      },
      {
        id: "t-door-1",
        sheet_id: "SYNTH-A102.pdf#1",
        condition_id: "c-tr",
        measure_role: "count",
        verts_norm: [[0.20, 0.35]],
      },
      {
        id: "r-nts-ignored",
        sheet_id: "SYNTH-NTS.pdf#1",
        condition_id: "c-epx",
        measure_role: "floor_area",
        label: "SITE KEY",
        verts_norm: [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2]],
      },
    ],
    ...overrides,
  };
}

test("MSQ_PRODUCT_TEMPLATE is explicitly marked UNVERIFIED until template export", () => {
  assert.equal(MSQ_PRODUCT_TEMPLATE.status, "UNVERIFIED until template export");
  assert.deepEqual(Object.keys(MSQ_PRODUCT_TEMPLATE.sheets), [...MSQ_PRODUCT_SHEET_ORDER]);
});

test("products_measuresquare.xlsx: workbook tabs, Row-1 headers & comments, roll/tile/linear/count/area mapping, XML escaping", () => {
  const project = syntheticProject();
  const { xlsxBytes, counts } = buildMeasureSquareProductXlsx(project.conditions, project.shapes);
  assert.deepEqual(counts, { Roll: 1, Tile: 1, Linear: 1, Count: 1, Area: 2 });

  const parts = unzipSync(xlsxBytes);
  const partNames = Object.keys(parts);
  assert.ok(partNames.includes("[Content_Types].xml"));
  assert.ok(partNames.includes("xl/workbook.xml"));
  assert.ok(partNames.includes("xl/styles.xml"));

  const wbXml = strFromU8(parts["xl/workbook.xml"]);
  assert.deepEqual(parseWorkbookSheets(wbXml), ["Roll", "Tile", "Linear", "Count", "Area"]);

  const ctXml = strFromU8(parts["[Content_Types].xml"]);
  MSQ_PRODUCT_SHEET_ORDER.forEach((sheetName, i) => {
    const idx = i + 1;
    assert.ok(ctXml.includes(`/xl/comments${idx}.xml`), `content types declares comments${idx}.xml`);
    const relsXml = strFromU8(parts[`xl/worksheets/_rels/sheet${idx}.xml.rels`]);
    assert.ok(relsXml.includes(`../comments${idx}.xml`), `sheet${idx} rels links comments${idx}.xml`);
    assert.ok(relsXml.includes(`../drawings/vmlDrawing${idx}.vml`), `sheet${idx} rels links vmlDrawing${idx}.vml`);
    assert.ok(strFromU8(parts[`xl/worksheets/sheet${idx}.xml`]).includes('<legacyDrawing r:id="rId2"/>'));
    assert.ok(strFromU8(parts[`xl/drawings/vmlDrawing${idx}.vml`]).includes('ObjectType="Note"'));

    const sheetCells = parseWorksheetCells(strFromU8(parts[`xl/worksheets/sheet${idx}.xml`]));
    const comments = parseCommentsXml(strFromU8(parts[`xl/comments${idx}.xml`]));
    const cols = MSQ_PRODUCT_TEMPLATE.sheets[sheetName];
    cols.forEach((col, ci) => {
      const ref = `${String.fromCharCode(65 + ci)}1`;
      assert.equal(sheetCells.get(ref), col.header, `${sheetName}!${ref} header matches template`);
      assert.equal(comments.get(ref), col.comment, `${sheetName}!${ref} comment matches template`);
    });
  });

  // Roll sheet (sheet1): CPT-1
  const rollCells = parseWorksheetCells(strFromU8(parts["xl/worksheets/sheet1.xml"]));
  assert.equal(rollCells.get("A2"), "CPT-1 - Broadloom & Carpet");
  assert.equal(rollCells.get("B2"), "CPT-1");
  assert.equal(rollCells.get("D2"), "SY");
  assert.equal(rollCells.get("E2"), 12);   // roll_width_ft
  assert.equal(rollCells.get("F2"), 150);  // roll_length_ft
  assert.equal(rollCells.get("G2"), 18);   // pattern_repeat_in
  assert.equal(rollCells.get("H2"), 10);   // waste_pct

  // Tile sheet (sheet2): LVT-1 (also verifies XML escaping of < > ")
  const tileCells = parseWorksheetCells(strFromU8(parts["xl/worksheets/sheet2.xml"]));
  assert.equal(tileCells.get("A2"), 'LVT-1 - Porcelain <Tile> "12x24"');
  assert.equal(tileCells.get("B2"), "LVT-1");
  assert.equal(tileCells.get("D2"), "SF");
  assert.equal(tileCells.get("E2"), 12);   // tile_width_in
  assert.equal(tileCells.get("F2"), 24);   // tile_length_in
  assert.equal(tileCells.get("G2"), 16);   // box_coverage_sf
  assert.equal(tileCells.get("H2"), 7.5);  // waste_pct

  // Linear sheet (sheet3): RB-1
  const linearCells = parseWorksheetCells(strFromU8(parts["xl/worksheets/sheet3.xml"]));
  assert.equal(linearCells.get("B2"), "RB-1");
  assert.equal(linearCells.get("D2"), "LF");
  assert.equal(linearCells.get("E2"), 0.33);
  assert.equal(linearCells.get("F2"), 5);

  // Count sheet (sheet4): TR-1
  const countCells = parseWorksheetCells(strFromU8(parts["xl/worksheets/sheet4.xml"]));
  assert.equal(countCells.get("B2"), "TR-1");
  assert.equal(countCells.get("D2"), "EA");

  // Area sheet (sheet5): EPX-1 + FINISH-TBD
  const areaCells = parseWorksheetCells(strFromU8(parts["xl/worksheets/sheet5.xml"]));
  assert.equal(areaCells.get("B2"), "EPX-1");
  assert.equal(areaCells.get("D2"), "SF");
  assert.equal(areaCells.get("E2"), 3);
  assert.equal(areaCells.get("B3"), "FINISH-TBD");
  assert.equal(areaCells.get("F3"), "#8a8f98");
  assert.equal(areaCells.get("G3"), "FLOOR360 Takeoff\\TBD");
});

test("rooms_summary.csv: totals match computeShapeMetrics, draft stamp, TBD flag, AI base_gross_unadjusted, NTS excluded", () => {
  const project = syntheticProject();
  const csv = buildMeasureSquareRoomsCsv(project);
  const firstLine = csv.split("\n")[0];
  assert.equal(firstLine, ROOMS_SUMMARY_HEADERS.join(","));

  const rows = parseCsvRows(csv);
  // 8 shapes total - 1 reconciled deduct - 1 NTS shape = 6 rows
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.sheet_id !== "SYNTH-NTS.pdf#1"), "NTS sheet excluded from CSV");

  const byId = new Map(rows.map((r) => [r.room_id, r]));
  const sheetA101 = project.sheets[0];
  const sheetA102 = project.sheets[1];
  const condById = new Map(project.conditions.map((c) => [c.id, c]));

  // Reconcile every row against computeShapeMetrics
  for (const s of project.shapes) {
    const row = byId.get(s.id);
    if (!row) continue;
    const sheet = s.sheet_id === sheetA101.sheet_id ? sheetA101 : sheetA102;
    const m = computeShapeMetrics(s, sheet.dims, sheet.upp, condById.get(s.condition_id));
    assert.ok(Math.abs(Number(row.net_area_sf) - (m.area_sf ?? 0)) < 0.01, `${s.id} net_area_sf matches report`);
    assert.ok(Math.abs(Number(row.perimeter_lf) - (m.perimeter_lf ?? 0)) < 0.01, `${s.id} perimeter_lf matches report`);
  }

  // Lobby cutout math + unconfirmed stamp
  const lobby = byId.get("r-lobby")!;
  assert.equal(lobby.gross_area_sf, "600.00");
  assert.equal(lobby.hole_area_sf, "24.00");
  assert.equal(lobby.net_area_sf, "576.00");
  assert.equal(lobby.scale_confirmed, "false");
  assert.equal(lobby.scale_warning, SCALE_UNCONFIRMED_STAMP);
  assert.equal(lobby.finish_status, "confirmed");
  assert.equal(lobby.level, "Level 1");

  // TBD room
  const tbd = byId.get("r-office-tbd")!;
  assert.equal(tbd.finish_tag, "FINISH-TBD");
  assert.equal(tbd.finish_status, "tbd");
  assert.equal(tbd.net_area_sf, "180.00");

  // AI-derived base vs manual base
  assert.equal(byId.get("b-lobby-ai")!.base_gross_unadjusted, "true");
  assert.equal(byId.get("b-lobby-ai")!.perimeter_lf, "100.00");
  assert.equal(byId.get("b-suite-manual")!.base_gross_unadjusted, "false");
  assert.equal(byId.get("b-suite-manual")!.perimeter_lf, "40.00");

  // Confirmed approved project omits SCALE UNCONFIRMED stamp on confirmed sheets
  const approvedCsv = buildMeasureSquareRoomsCsv(syntheticProject({ status: "approved" }));
  const approvedById = new Map(parseCsvRows(approvedCsv).map((r) => [r.room_id, r]));
  assert.equal(approvedById.get("r-suite-l2")!.scale_confirmed, "true");
  assert.equal(approvedById.get("r-suite-l2")!.scale_warning, "");
  assert.equal(approvedById.get("r-lobby")!.scale_confirmed, "false");
  assert.equal(approvedById.get("r-lobby")!.scale_warning, SCALE_UNCONFIRMED_STAMP);
});

test("buildMeasureSquareBundle: unzips every calibrated sheet DXF, xlsx, csv, readme, manifest; skips NTS with warning", () => {
  const project = syntheticProject();
  const bundle = buildMeasureSquareBundle(project);
  const entries = unzipSync(bundle.zipBytes);
  const names = Object.keys(entries);

  assert.deepEqual(names.sort(), [...bundle.files].sort());
  assert.ok(names.includes("Synthetic Clinic_A-101_msq.dxf"));
  assert.ok(names.includes("Synthetic Clinic_A-102_msq.dxf"));
  assert.ok(!names.some((n) => n.includes("A-001")), "NTS sheet has no DXF in bundle");
  assert.ok(names.includes("products_measuresquare.xlsx"));
  assert.ok(names.includes("rooms_summary.csv"));
  assert.ok(names.includes("README-IMPORT.txt"));
  assert.ok(names.includes("manifest.json"));

  // Check DXF contents
  const dxfA101 = strFromU8(entries["Synthetic Clinic_A-101_msq.dxf"]);
  assert.ok(dxfA101.startsWith(`999\n${DXF_STAMP}`));
  assert.ok(dxfA101.includes("$INSUNITS\n70\n2\n"), "default feet ($INSUNITS=2)");
  assert.ok(dxfA101.includes(SCALE_UNCONFIRMED_STAMP));

  // Check manifest
  const manifest = JSON.parse(strFromU8(entries["manifest.json"]));
  assert.equal(manifest.format, "opentakeoff.measuresquare.bundle.v1");
  assert.equal(manifest.product_template_status, "UNVERIFIED until template export");
  assert.equal(manifest.sheets.length, 2);
  assert.equal(manifest.skipped_sheets.length, 1);
  assert.equal(manifest.skipped_sheets[0].sheet_id, "SYNTH-NTS.pdf#1");
  assert.equal(manifest.room_count, 2);
  assert.equal(manifest.tbd_room_count, 1);
  assert.equal(manifest.base_run_count, 2);
  assert.equal(manifest.total_confirmed_floor_sf, 1576); // 576 + 1000
  assert.equal(manifest.total_tbd_floor_sf, 180);
  assert.equal(manifest.total_base_lf, 140); // 100 + 40
  assert.ok(manifest.warnings.some((w: string) => /NOT TO SCALE/i.test(w)));
  assert.ok(manifest.warnings.includes(SCALE_UNCONFIRMED_STAMP));

  // Check DXF <-> CSV <-> manifest scale_confirmed agreement
  const dxfA102 = strFromU8(entries["Synthetic Clinic_A-102_msq.dxf"]);
  assert.ok(!dxfA102.includes(SCALE_UNCONFIRMED_STAMP), "approved confirmed sheet A-102 omits DXF unconfirmed stamp");
  const csvRows = parseCsvRows(strFromU8(entries["rooms_summary.csv"]));
  const suiteRow = csvRows.find((r) => r.room_id === "r-suite-l2")!;
  assert.equal(suiteRow.scale_confirmed, "true");
  assert.equal(suiteRow.scale_warning, "");
  assert.equal(manifest.sheets.find((s: { sheet_label: string }) => s.sheet_label === "A-102").scale_confirmed, true);
  assert.equal(manifest.sheets.find((s: { sheet_label: string }) => s.sheet_label === "A-101").scale_confirmed, false);

  // Check README-IMPORT.txt
  const readme = strFromU8(entries["README-IMPORT.txt"]);
  assert.ok(readme.includes("OT-SCALE-REF"));
  assert.ok(readme.includes("UNVERIFIED until template export"));
  assert.ok(readme.includes("SCALE UNCONFIRMED"));
  assert.ok(readme.includes("A-001"));
});

test("buildMeasureSquareBundle: inches option propagates $INSUNITS=1 and deduplicates colliding sheet labels", () => {
  const project = syntheticProject({
    status: "approved",
    nts_sheets: [],
    sheets: [
      { sheet_id: "p1", label: "A-101", dims: { w: 3000, h: 2000 }, upp: 0.05, scale_confirmed: true },
      { sheet_id: "p2", label: "A-101", dims: { w: 3000, h: 2000 }, upp: 0.05, scale_confirmed: true },
    ],
    shapes: [],
  });
  const bundle = buildMeasureSquareBundle(project, { units: "in" });
  const entries = unzipSync(bundle.zipBytes);
  assert.ok(entries["Synthetic Clinic_A-101_msq.dxf"]);
  assert.ok(entries["Synthetic Clinic_A-101_msq_2.dxf"]);
  assert.ok(strFromU8(entries["Synthetic Clinic_A-101_msq.dxf"]).includes("$INSUNITS\n70\n1\n"));
  assert.equal(bundle.manifest.units, "in");
  assert.deepEqual(bundle.warnings, []);
});

test("rooms_summary.csv neutralizes formula-leading room labels", () => {
  const project = syntheticProject({
    shapes: [
      {
        id: "r-formula",
        sheet_id: "SYNTH-A102.pdf#1",
        condition_id: "c-cpt",
        measure_role: "floor_area",
        label: "=CMD('calc')",
        verts_norm: [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2]],
      },
    ],
  });
  const rows = parseCsvRows(buildMeasureSquareRoomsCsv(project));
  assert.equal(rows[0].room_label, "'=CMD('calc')");
});

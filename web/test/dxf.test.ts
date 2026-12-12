// DXF export (dxf.ts) — pins the contract a CAD user leans on: the file is
// structurally R2000 (sections, handles, tables), every takeoff bucket lands
// on its own named layer, rings are CLOSED lwpolylines whose area equals the
// Report's to rounding, the Y axis flips to CAD convention, counts become
// circles, holes ride as their own closed ring, reconciled deducts are not
// double-shipped, metres scale the frame, and nothing is dropped silently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSheetDxf, dxfLayerName, dxfFileName, polylabel, DXF_STAMP, SCALE_UNCONFIRMED_STAMP, type DxfSheetInput } from "../src/lib/dxf.ts";
import { computeShapeMetrics } from "../src/lib/shapeMetrics.js";

const SHEET = "plan.pdf#1";
const DIMS = { w: 3000, h: 2000 };
const UPP = 0.05;   // 20 px per foot → 150 ft × 100 ft sheet
const CONDS = [
  { id: "c1", finish_tag: "LVT-1" },
  { id: "c2", finish_tag: "CPT 2" },
  { id: "c3", finish_tag: "RB/4\"" },
];

/** Parse a DXF text into [code, value] pairs. */
function pairs(dxf: string): [number, string][] {
  const lines = dxf.split("\n");
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i]), lines[i + 1]]);
  return out;
}

/** Entities in the ENTITIES section as {type, layer, pts, closed, r, text}. */
function entities(dxf: string) {
  const p = pairs(dxf);
  const start = p.findIndex(([c, v], i) => c === 2 && v === "ENTITIES" && p[i - 1][1] === "SECTION");
  const ents: { type: string; layer: string; pts: [number, number][]; closed: boolean; r?: number; text?: string; handle?: string }[] = [];
  let cur: (typeof ents)[number] | null = null;
  for (let i = start + 1; i < p.length; i++) {
    const [c, v] = p[i];
    if (c === 0) {
      if (v === "ENDSEC") break;
      cur = { type: v, layer: "", pts: [], closed: false };
      ents.push(cur);
    } else if (cur) {
      if (c === 8) cur.layer = v;
      if (c === 5) cur.handle = v;
      if (c === 10) cur.pts.push([Number(v), 0]);
      if (c === 20) cur.pts[cur.pts.length - 1][1] = Number(v);
      if (c === 70) cur.closed = (Number(v) & 1) === 1;
      if (c === 40) cur.r = Number(v);
      if (c === 1) cur.text = v;
    }
  }
  return ents;
}

function shoelace(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length]; a += x0 * y1 - x1 * y0; }
  return Math.abs(a) / 2;
}

const room = { id: "s1", sheet_id: SHEET, condition_id: "c1", measure_role: "floor_area", label: "101 LOBBY",
  verts_norm: [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]] as [number, number][] };   // 30 ft × 20 ft = 600 SF

test("structure: R2000 header, stamp first, every section, tables with handles, EOF", () => {
  const { dxf, layers, entities: n } = buildSheetDxf({ sheet_id: SHEET, label: "A-101", dims: DIMS, upp: UPP, shapes: [room], conditions: CONDS });
  assert.ok(dxf.startsWith(`999\n${DXF_STAMP}`), "authorship stamp is the first group");
  const p = pairs(dxf);
  const sections = p.filter(([c], i) => c === 2 && p[i - 1][0] === 0 && p[i - 1][1] === "SECTION").map(([, v]) => v);
  assert.deepEqual(sections, ["HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS"]);
  assert.equal(p[p.length - 1][1], "EOF");
  assert.ok(p.some(([c, v], i) => c === 9 && v === "$ACADVER" && p[i + 1][1] === "AC1015"));
  assert.ok(p.some(([c, v], i) => c === 9 && v === "$INSUNITS" && p[i + 1][1] === "2"), "feet");
  const tables = p.filter(([c], i) => c === 2 && p[i - 1][1] === "TABLE").map(([, v]) => v);
  assert.deepEqual(tables, ["VPORT", "LTYPE", "LAYER", "STYLE", "VIEW", "UCS", "APPID", "DIMSTYLE", "BLOCK_RECORD"]);
  // every handle unique, and $HANDSEED above all of them
  const handles = p.filter(([c], i) => (c === 5 && p[i - 1][1] !== "$HANDSEED") || c === 105).map(([, v]) => v);
  assert.equal(new Set(handles).size, handles.length, "handles unique");
  const seed = parseInt(p[p.findIndex(([c, v]) => c === 9 && v === "$HANDSEED") + 1][1], 16);
  for (const hd of handles) assert.ok(parseInt(hd, 16) < seed, `handle ${hd} below $HANDSEED`);
  assert.deepEqual(layers, ["OT-LVT-1", "OT-LABELS"]);
  assert.equal(n, 2);
});

test("a floor ring: closed LWPOLYLINE on OT-<TAG>, Y flipped to bottom-left origin, area = Report SF", () => {
  const { dxf } = buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: UPP, shapes: [room], conditions: CONDS });
  const [ring, label] = entities(dxf);
  assert.equal(ring.type, "LWPOLYLINE");
  assert.equal(ring.layer, "OT-LVT-1");
  assert.equal(ring.closed, true);
  // nx 0.1 → 15 ft; ny 0.1 (near the TOP of the sheet) → 100 − 10 = 90 ft up
  assert.deepEqual(ring.pts[0], [15, 90]);
  assert.deepEqual(ring.pts[2], [45, 70]);
  const sf = computeShapeMetrics(room, DIMS, UPP, CONDS[0]).area_sf;
  assert.equal(sf, 600);
  assert.ok(Math.abs(shoelace(ring.pts) - sf) < 1e-6, "CAD area matches the Report");
  assert.equal(label.type, "TEXT");
  assert.equal(label.layer, "OT-LABELS");
  assert.equal(label.text, "101 LOBBY");
  assert.deepEqual(label.pts[0], [30, 80], "label at the centroid");
});

test("roles map to layers: deduct, hole ring, wall, linear (curved flattens), count → circle", () => {
  const shapes = [
    room,
    { id: "d1", sheet_id: SHEET, condition_id: "c1", measure_role: "deduct", verts_norm: [[0.12, 0.12], [0.14, 0.12], [0.14, 0.14]] as [number, number][] },
    { id: "h1", sheet_id: SHEET, condition_id: "c2", measure_role: "floor_area", verts_norm: [[0.5, 0.5], [0.7, 0.5], [0.7, 0.7], [0.5, 0.7]] as [number, number][],
      verts_norm_holes: [[[0.55, 0.55], [0.6, 0.55], [0.6, 0.6], [0.55, 0.6]] as [number, number][]] },
    { id: "w1", sheet_id: SHEET, condition_id: "c3", measure_role: "surface_area", verts_norm: [[0, 0.9], [0.5, 0.9]] as [number, number][], height_ft: 4 },
    { id: "l1", sheet_id: SHEET, condition_id: "c3", measure_role: "linear", curved: true, verts_norm: [[0.1, 0.8], [0.2, 0.85], [0.3, 0.8]] as [number, number][] },
    { id: "k1", sheet_id: SHEET, condition_id: "c2", measure_role: "count", verts_norm: [[0.9, 0.9]] as [number, number][] },
  ];
  const b = buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: UPP, shapes, conditions: CONDS });
  assert.deepEqual(b.layers, ["OT-LVT-1", "OT-LABELS", "OT-LVT-1-DEDUCT", "OT-CPT 2", "OT-CPT 2-HOLE", "OT-RB-4-WALL", "OT-RB-4-LINEAR", "OT-CPT 2-COUNT"]);
  const e = entities(b.dxf);
  const on = (layer: string) => e.filter((x) => x.layer === layer);
  assert.equal(on("OT-LVT-1-DEDUCT")[0].closed, true);
  assert.equal(on("OT-CPT 2-HOLE").length, 1);
  assert.equal(on("OT-CPT 2-HOLE")[0].closed, true);
  assert.equal(on("OT-RB-4-WALL")[0].closed, false);
  assert.deepEqual(on("OT-RB-4-WALL")[0].pts, [[0, 10], [75, 10]]);
  const lin = on("OT-RB-4-LINEAR")[0];
  assert.equal(lin.closed, false);
  assert.ok(lin.pts.length > 3, "curved linear is flattened into more than its 3 control points");
  const k = on("OT-CPT 2-COUNT")[0];
  assert.equal(k.type, "CIRCLE");
  assert.deepEqual(k.pts[0], [135, 10]);
  assert.equal(k.r, 0.5);
  assert.equal(b.shapes, 6);
  assert.deepEqual(b.skipped, []);
});

test("nothing drops silently: reconciled deducts, degenerate rings, other sheets, unknown roles", () => {
  const shapes = [
    room,
    { id: "d2", sheet_id: SHEET, condition_id: "c1", measure_role: "deduct", cuts_shape_id: "s1", verts_norm: [[0.12, 0.12], [0.14, 0.12], [0.14, 0.14]] as [number, number][] },
    { id: "bad", sheet_id: SHEET, condition_id: "c1", measure_role: "floor_area", verts_norm: [[0.1, 0.1], [0.2, 0.2]] as [number, number][] },
    { id: "elsewhere", sheet_id: "plan.pdf#2", condition_id: "c1", measure_role: "floor_area", verts_norm: room.verts_norm },
    { id: "odd", sheet_id: SHEET, condition_id: "c1", measure_role: "mystery", verts_norm: room.verts_norm },
  ];
  const b = buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: UPP, shapes, conditions: CONDS });
  assert.equal(b.shapes, 1);
  assert.deepEqual(b.skipped.map((s) => s.id), ["d2", "bad", "odd"]);
  assert.match(b.skipped[0].reason, /reconciled into s1/);
  assert.equal(entities(b.dxf).filter((e) => e.type === "LWPOLYLINE").length, 1, "the other sheet's ring is not here");
});

test("metres: $INSUNITS 6 and the frame scales by 0.3048", () => {
  const b = buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: UPP, shapes: [room], conditions: CONDS }, { units: "m" });
  assert.ok(b.dxf.includes("$INSUNITS\n70\n6\n"));
  const ring = entities(b.dxf)[0];
  assert.ok(Math.abs(ring.pts[0][0] - 15 * 0.3048) < 1e-9);
  assert.ok(Math.abs(shoelace(ring.pts) - 600 * 0.3048 * 0.3048) < 1e-6);
});

test("refuses without a scale or dims — a CAD file in pixels is worse than none", () => {
  assert.throws(() => buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: 0, shapes: [room], conditions: CONDS }), /no scale/);
  assert.throws(() => buildSheetDxf({ sheet_id: SHEET, dims: { w: 0, h: 0 }, upp: UPP, shapes: [room], conditions: CONDS }), /no image dimensions/);
});

test("an empty sheet still writes a valid file with sheet-sized extents and no takeoff layers", () => {
  const b = buildSheetDxf({ sheet_id: SHEET, dims: DIMS, upp: UPP, shapes: [], conditions: CONDS });
  assert.equal(b.entities, 0);
  assert.deepEqual(b.layers, []);
  assert.equal(b.extents, null);
  assert.ok(b.dxf.includes("$LIMMAX\n10\n150\n20\n100\n"));
});

test("layer names: forbidden characters fold to '-', upper-case, empty → UNTAGGED, capped", () => {
  assert.equal(dxfLayerName("lvt-1"), "OT-LVT-1");
  assert.equal(dxfLayerName('RB/4"'), "OT-RB-4");
  assert.equal(dxfLayerName("a<b>c:d;e?f*g|h,i=j`k"), "OT-A-B-C-D-E-F-G-H-I-J-K");
  assert.equal(dxfLayerName("  "), "OT-UNTAGGED");
  assert.equal(dxfLayerName(undefined, "WALL"), "OT-UNTAGGED-WALL");
  assert.equal(dxfLayerName("x".repeat(80)).length, "OT-".length + 48);
});

test("file names are filesystem-safe and carry the sheet", () => {
  assert.equal(dxfFileName("Mayflower Apts", "A-101"), "Mayflower Apts_A-101.dxf");
  assert.equal(dxfFileName("", "plan.pdf#2"), "takeoff_plan.pdf#2.dxf");
  assert.equal(dxfFileName("a/b:c", ""), "a-b-c.dxf");
});

// ---------------------------------------------------------------------------
// MeasureSquare DXF profile (PR1) — parseDxfForTest, structural R2000 audit,
// round-trip area/perimeter fidelity in ft & in, polylabel visual center,
// layer invariants, draft/unconfirmed-scale stamp, NTS skip, and sample DXF.

interface ParsedDxfEntity {
  type: string;
  handle: string;
  owner: string;
  layer: string;
  pts: [number, number][];
  endPt?: [number, number];
  closed: boolean;
  r?: number;
  text?: string;
  height?: number;
}

interface ParsedDxf {
  stamp: string;
  sections: string[];
  header: Map<string, string[]>;
  tables: string[];
  layers: { name: string; color: number; handle: string }[];
  handles: string[];
  entities: ParsedDxfEntity[];
  eof: boolean;
}

function parseDxfForTest(dxf: string): ParsedDxf {
  const p = pairs(dxf);
  const stamp = p[0]?.[0] === 999 ? p[0][1] : "";
  const sections: string[] = [];
  const header = new Map<string, string[]>();
  const tables: string[] = [];
  const layers: ParsedDxf["layers"] = [];
  const handles: string[] = [];
  const ents: ParsedDxfEntity[] = [];

  let sec = "";
  let inTable = "";
  let curHeaderVar = "";
  let curLayer: { name: string; color: number; handle: string } | null = null;
  let curEnt: ParsedDxfEntity | null = null;

  for (let i = 0; i < p.length; i++) {
    const [c, v] = p[i];
    if (c === 0 && v === "SECTION" && p[i + 1]?.[0] === 2) {
      sec = p[i + 1][1];
      sections.push(sec);
      i++;
      continue;
    }
    if (c === 0 && v === "ENDSEC") {
      if (curLayer) { layers.push(curLayer); curLayer = null; }
      curEnt = null;
      sec = "";
      inTable = "";
      curHeaderVar = "";
      continue;
    }
    if ((c === 5 && curHeaderVar !== "$HANDSEED") || c === 105) handles.push(v);

    if (sec === "HEADER") {
      if (c === 9) { curHeaderVar = v; header.set(v, []); }
      else if (curHeaderVar) header.get(curHeaderVar)!.push(`${c}:${v}`);
    } else if (sec === "TABLES") {
      if (c === 0 && v === "TABLE" && p[i + 1]?.[0] === 2) {
        inTable = p[i + 1][1];
        tables.push(inTable);
        i++;
        continue;
      }
      if (c === 0 && v === "ENDTAB") {
        if (curLayer) { layers.push(curLayer); curLayer = null; }
        inTable = "";
        continue;
      }
      if (inTable === "LAYER") {
        if (c === 0 && v === "LAYER") {
          if (curLayer) layers.push(curLayer);
          curLayer = { name: "", color: 7, handle: "" };
        } else if (curLayer) {
          if (c === 2) curLayer.name = v;
          if (c === 62) curLayer.color = Number(v);
          if (c === 5) curLayer.handle = v;
        }
      }
    } else if (sec === "ENTITIES") {
      if (c === 0) {
        curEnt = { type: v, handle: "", owner: "", layer: "", pts: [], closed: false };
        ents.push(curEnt);
      } else if (curEnt) {
        if (c === 5) curEnt.handle = v;
        if (c === 330) curEnt.owner = v;
        if (c === 8) curEnt.layer = v;
        if (c === 10) curEnt.pts.push([Number(v), 0]);
        if (c === 20 && curEnt.pts.length) curEnt.pts[curEnt.pts.length - 1][1] = Number(v);
        if (c === 11) curEnt.endPt = [Number(v), curEnt.endPt?.[1] ?? 0];
        if (c === 21) curEnt.endPt = [curEnt.endPt?.[0] ?? 0, Number(v)];
        if (c === 70) curEnt.closed = (Number(v) & 1) === 1;
        if (c === 40) { if (curEnt.type === "CIRCLE") curEnt.r = Number(v); else curEnt.height = Number(v); }
        if (c === 1) curEnt.text = v;
      }
    }
  }
  const eof = p.length > 0 && p[p.length - 1][0] === 0 && p[p.length - 1][1] === "EOF";
  return { stamp, sections, header, tables, layers, handles, entities: ents, eof };
}

function auditR2000(parsed: ParsedDxf, expectedInsunits: number) {
  assert.ok(parsed.stamp.startsWith(DXF_STAMP), "stamp starts with DXF_STAMP");
  assert.deepEqual(parsed.sections, ["HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS"]);
  assert.equal(parsed.eof, true, "file terminates with EOF");
  assert.deepEqual(parsed.header.get("$ACADVER"), ["1:AC1015"]);
  assert.deepEqual(parsed.header.get("$INSUNITS"), [`70:${expectedInsunits}`]);
  assert.deepEqual(parsed.tables, ["VPORT", "LTYPE", "LAYER", "STYLE", "VIEW", "UCS", "APPID", "DIMSTYLE", "BLOCK_RECORD"]);
  assert.equal(new Set(parsed.handles).size, parsed.handles.length, "all handles unique");
  const seedRaw = parsed.header.get("$HANDSEED")?.[0]?.split(":")[1] ?? "0";
  const seed = parseInt(seedRaw, 16);
  assert.ok(Number.isFinite(seed) && seed > 0, "$HANDSEED valid hex");
  for (const hd of parsed.handles) {
    assert.ok(parseInt(hd, 16) < seed, `handle ${hd} below $HANDSEED ${seedRaw}`);
  }
  const declaredLayers = new Set(parsed.layers.map((l) => l.name));
  assert.ok(declaredLayers.has("0"), "layer 0 declared");
  for (const e of parsed.entities) {
    assert.ok(declaredLayers.has(e.layer), `entity layer ${e.layer} declared in LAYER table`);
    assert.ok(e.handle.length > 0, `entity ${e.type} has handle`);
  }
}

function pointInRing(pt: [number, number], ring: [number, number][]): boolean {
  let inside = false;
  const [px, py] = pt;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polylineLength(pts: [number, number][], closed: boolean): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
    sum += Math.hypot(x1 - x0, y1 - y0);
  }
  return sum;
}

/** Synthetic multi-room plan (zero customer data) matching demo/measuresquare-synthetic-sample.dxf.
 * Sheet is 3000×2000 px at 0.05 ft/px = 150 ft × 100 ft:
 * - 101 LOBBY (LVT-1): 30×20 ft = 600 SF gross, 6×4 ft = 24 SF centered column hole → 576 SF net, 100 LF outer perimeter
 * - 102 CORRIDOR (CPT-1): L-shaped concave room (40×10 + 10×20 = 600 SF), 140 LF perimeter
 * - 103 OFFICE (FINISH-TBD): 15×12 ft = 180 SF, 54 LF perimeter
 * - RB-1 base along 101 LOBBY perimeter: 100 LF open polyline
 */
function syntheticMsqPlan(overrides: Partial<DxfSheetInput> = {}): DxfSheetInput {
  return {
    sheet_id: "SYNTHETIC-A101.pdf#1",
    label: "A-101",
    dims: { w: 3000, h: 2000 },
    upp: 0.05,
    scale_confirmed: false,
    status: "draft",
    conditions: [
      { id: "c-lvt", finish_tag: "LVT-1", name: "Luxury Vinyl Tile" },
      { id: "c-cpt", finish_tag: "CPT-1", name: "Modular Carpet Tile" },
      { id: "c-rb", finish_tag: "RB-1", name: "4in Rubber Base" },
      { id: "c-tbd", finish_tag: "FINISH-TBD", name: "Finish TBD", finishStatus: "tbd" },
    ],
    shapes: [
      {
        id: "r-lobby",
        sheet_id: "SYNTHETIC-A101.pdf#1",
        condition_id: "c-lvt",
        measure_role: "floor_area",
        label: "101 LOBBY",
        // x: 15..45 ft (0.10..0.30), y_top: 10..30 ft (0.10..0.30) → 30×20 = 600 SF
        verts_norm: [[0.10, 0.10], [0.30, 0.10], [0.30, 0.30], [0.10, 0.30]],
        // centered column island: x: 27..33 ft (0.18..0.22), y_top: 18..22 ft (0.18..0.22) → 6×4 = 24 SF
        verts_norm_holes: [[[0.18, 0.18], [0.22, 0.18], [0.22, 0.22], [0.18, 0.22]]],
      },
      {
        id: "r-lobby-deduct-reconciled",
        sheet_id: "SYNTHETIC-A101.pdf#1",
        condition_id: "c-lvt",
        measure_role: "deduct",
        cuts_shape_id: "r-lobby",
        verts_norm: [[0.18, 0.18], [0.22, 0.18], [0.22, 0.22], [0.18, 0.22]],
      },
      {
        id: "r-corridor",
        sheet_id: "SYNTHETIC-A101.pdf#1",
        condition_id: "c-cpt",
        measure_role: "floor_area",
        label: "102 CORRIDOR",
        // L-shape: x in [60..100 ft] (0.40..0.6666667), y_top in [10..40 ft] (0.10..0.40)
        // Top leg 40×10 ft + Left leg 10×20 ft = 600 SF, perimeter = 40+10+30+20+10+30 = 140 LF
        verts_norm: [
          [60 / 150, 10 / 100],
          [100 / 150, 10 / 100],
          [100 / 150, 20 / 100],
          [70 / 150, 20 / 100],
          [70 / 150, 40 / 100],
          [60 / 150, 40 / 100],
        ],
      },
      {
        id: "r-office-tbd",
        sheet_id: "SYNTHETIC-A101.pdf#1",
        condition_id: "c-tbd",
        measure_role: "floor_area",
        label: "103 OFFICE",
        finishStatus: "tbd",
        // 15×12 ft = 180 SF, perimeter = 54 LF
        verts_norm: [[15 / 150, 45 / 100], [30 / 150, 45 / 100], [30 / 150, 57 / 100], [15 / 150, 57 / 100]],
      },
      {
        id: "b-lobby",
        sheet_id: "SYNTHETIC-A101.pdf#1",
        condition_id: "c-rb",
        measure_role: "linear",
        // 100 LF perimeter run around 101 LOBBY
        verts_norm: [[0.10, 0.10], [0.30, 0.10], [0.30, 0.30], [0.10, 0.30], [0.10, 0.10]],
      },
    ],
    ...overrides,
  };
}

test("default CAD profile stays byte-identical when profile is omitted vs explicit 'cad'", () => {
  const input: DxfSheetInput = { sheet_id: SHEET, label: "A-101", dims: DIMS, upp: UPP, shapes: [room], conditions: CONDS };
  const a = buildSheetDxf(input);
  const b = buildSheetDxf(input, { profile: "cad" });
  assert.equal(a.dxf, b.dxf);
  assert.deepEqual(a.layers, ["OT-LVT-1", "OT-LABELS"]);
  assert.deepEqual(a.warnings, []);
});

test("measuresquare profile (feet): R2000 audit, layer invariants, 20'-0\" scale bar, area/perimeter within 0.01, labels inside outer & outside holes", () => {
  const plan = syntheticMsqPlan();
  const build = buildSheetDxf(plan, { profile: "measuresquare" });
  const parsed = parseDxfForTest(build.dxf);

  auditR2000(parsed, 2);
  assert.equal(build.skipped_sheet, undefined);
  assert.deepEqual(build.warnings, [SCALE_UNCONFIRMED_STAMP]);
  assert.deepEqual(build.skipped.map((s) => s.id), ["r-lobby-deduct-reconciled"]);

  // Required layers present
  for (const expected of ["OT-FLR-LVT-1", "OT-HOLE-LVT-1", "OT-FLR-CPT-1", "OT-FLR-TBD", "OT-BASE-RB-1", "OT-ROOMS-CLEAN", "OT-LABELS", "OT-SCALE-REF", "OT-NOTES"]) {
    assert.ok(build.layers.includes(expected), `layer ${expected} present`);
  }

  const on = (layer: string) => parsed.entities.filter((e) => e.layer === layer);

  // Layer invariants & geometry fidelity (within 0.01 SF / 0.01 LF)
  const lobbyOuter = on("OT-FLR-LVT-1");
  const lobbyHole = on("OT-HOLE-LVT-1");
  assert.equal(lobbyOuter.length, 1);
  assert.equal(lobbyHole.length, 1);
  assert.equal(lobbyOuter[0].closed, true);
  assert.equal(lobbyHole[0].closed, true);
  assert.ok(Math.abs(shoelace(lobbyOuter[0].pts) - 600) < 0.01, "lobby gross area = 600 SF");
  assert.ok(Math.abs(shoelace(lobbyHole[0].pts) - 24) < 0.01, "lobby hole area = 24 SF");
  assert.ok(Math.abs((shoelace(lobbyOuter[0].pts) - shoelace(lobbyHole[0].pts)) - 576) < 0.01, "lobby net area = 576 SF");
  assert.ok(Math.abs(polylineLength(lobbyOuter[0].pts, true) - 100) < 0.01, "lobby perimeter = 100 LF");

  const corr = on("OT-FLR-CPT-1");
  assert.equal(corr.length, 1);
  assert.equal(corr[0].closed, true);
  assert.ok(Math.abs(shoelace(corr[0].pts) - 600) < 0.01, "corridor L-shape area = 600 SF");
  assert.ok(Math.abs(polylineLength(corr[0].pts, true) - 140) < 0.01, "corridor L-shape perimeter = 140 LF");

  const tbd = on("OT-FLR-TBD");
  assert.equal(tbd.length, 1);
  assert.equal(tbd[0].closed, true);
  assert.ok(Math.abs(shoelace(tbd[0].pts) - 180) < 0.01, "TBD office area = 180 SF");
  assert.ok(Math.abs(polylineLength(tbd[0].pts, true) - 54) < 0.01, "TBD office perimeter = 54 LF");

  const base = on("OT-BASE-RB-1");
  assert.equal(base.length, 1);
  assert.equal(base[0].closed, false);
  assert.ok(Math.abs(polylineLength(base[0].pts, false) - 100) < 0.01, "base run = 100 LF");

  // OT-ROOMS-CLEAN carries every floor outer ring + every hole ring (3 rooms + 1 hole = 4 closed rings)
  const clean = on("OT-ROOMS-CLEAN");
  assert.equal(clean.length, 4);
  assert.ok(clean.every((e) => e.type === "LWPOLYLINE" && e.closed), "every clean room entity is a closed LWPOLYLINE");

  // Labels via polylabel: strictly inside outer ring AND strictly outside holes
  const labels = on("OT-LABELS");
  assert.equal(labels.length, 3);
  const labelByText = new Map(labels.map((l) => [l.text!, l.pts[0]]));
  const lobbyLabel = labelByText.get("101 LOBBY")!;
  assert.ok(pointInRing(lobbyLabel, lobbyOuter[0].pts), "101 LOBBY label inside outer ring");
  assert.ok(!pointInRing(lobbyLabel, lobbyHole[0].pts), "101 LOBBY label outside centered column hole");
  const corrLabel = labelByText.get("102 CORRIDOR")!;
  assert.ok(pointInRing(corrLabel, corr[0].pts), "102 CORRIDOR label inside concave L-shape");
  const tbdLabel = labelByText.get("103 OFFICE")!;
  assert.ok(pointInRing(tbdLabel, tbd[0].pts), "103 OFFICE label inside outer ring");

  // 20'-0" scale reference bar on OT-SCALE-REF
  const scaleLines = on("OT-SCALE-REF").filter((e) => e.type === "LINE");
  assert.equal(scaleLines.length, 3, "main bar + 2 end ticks");
  const barLen = Math.hypot(scaleLines[0].endPt![0] - scaleLines[0].pts[0][0], scaleLines[0].endPt![1] - scaleLines[0].pts[0][1]);
  assert.ok(Math.abs(barLen - 20) < 1e-4, `scale bar length = 20 ft, got ${barLen}`);

  // Unconfirmed-scale stamp on OT-NOTES
  const noteTexts = on("OT-NOTES").filter((e) => e.type === "TEXT").map((e) => e.text);
  assert.ok(noteTexts.includes(SCALE_UNCONFIRMED_STAMP), "OT-NOTES carries unconfirmed-scale stamp");
});

test("measuresquare profile (inches): $INSUNITS=1, area within 0.01 SF and perimeter within 0.01 LF, 240\" scale bar", () => {
  const plan = syntheticMsqPlan({ scale_confirmed: true, status: "approved" });
  const build = buildSheetDxf(plan, { profile: "measuresquare", units: "in" });
  const parsed = parseDxfForTest(build.dxf);

  auditR2000(parsed, 1);
  assert.deepEqual(build.warnings, [], "confirmed approved sheet emits no unconfirmed-scale warning");

  const on = (layer: string) => parsed.entities.filter((e) => e.layer === layer);
  const noteTexts = on("OT-NOTES").filter((e) => e.type === "TEXT").map((e) => e.text);
  assert.ok(!noteTexts.includes(SCALE_UNCONFIRMED_STAMP), "confirmed approved sheet omits unconfirmed stamp");

  // Area in sq in / 144 = SF; perimeter in in / 12 = LF
  const lobbyOuter = on("OT-FLR-LVT-1")[0];
  const lobbyHole = on("OT-HOLE-LVT-1")[0];
  const lobbyNetSf = (shoelace(lobbyOuter.pts) - shoelace(lobbyHole.pts)) / 144;
  assert.ok(Math.abs(lobbyNetSf - 576) < 0.01, `inches lobby net SF = 576, got ${lobbyNetSf}`);
  assert.ok(Math.abs(polylineLength(lobbyOuter.pts, true) / 12 - 100) < 0.01, "inches lobby perimeter = 100 LF");

  const corr = on("OT-FLR-CPT-1")[0];
  assert.ok(Math.abs(shoelace(corr.pts) / 144 - 600) < 0.01, "inches corridor area = 600 SF");
  assert.ok(Math.abs(polylineLength(corr.pts, true) / 12 - 140) < 0.01, "inches corridor perimeter = 140 LF");

  const base = on("OT-BASE-RB-1")[0];
  assert.ok(Math.abs(polylineLength(base.pts, false) / 12 - 100) < 0.01, "inches base run = 100 LF");

  const scaleLines = on("OT-SCALE-REF").filter((e) => e.type === "LINE");
  const barLenIn = Math.hypot(scaleLines[0].endPt![0] - scaleLines[0].pts[0][0], scaleLines[0].endPt![1] - scaleLines[0].pts[0][1]);
  assert.ok(Math.abs(barLenIn - 240) < 1e-4, `inches scale bar = 240 in, got ${barLenIn}`);
});

test("measuresquare profile: draft status OR scale_confirmed:false triggers OT-NOTES warning stamp", () => {
  const fromDraft = buildSheetDxf(syntheticMsqPlan({ scale_confirmed: true, status: "draft" }), { profile: "measuresquare" });
  assert.ok(fromDraft.warnings.includes(SCALE_UNCONFIRMED_STAMP));
  assert.ok(parseDxfForTest(fromDraft.dxf).entities.some((e) => e.layer === "OT-NOTES" && e.text === SCALE_UNCONFIRMED_STAMP));

  const fromUnconf = buildSheetDxf(syntheticMsqPlan({ scale_confirmed: false, status: "approved" }), { profile: "measuresquare" });
  assert.ok(fromUnconf.warnings.includes(SCALE_UNCONFIRMED_STAMP));
  assert.ok(parseDxfForTest(fromUnconf.dxf).entities.some((e) => e.layer === "OT-NOTES" && e.text === SCALE_UNCONFIRMED_STAMP));
});

test("measuresquare profile: NTS sheet is skipped with a warning even when upp is 0", () => {
  const ntsViaFlag = buildSheetDxf(syntheticMsqPlan({ nts: true, upp: 0 }), { profile: "measuresquare" });
  assert.equal(ntsViaFlag.dxf, "");
  assert.equal(ntsViaFlag.skipped_sheet, true);
  assert.equal(ntsViaFlag.entities, 0);
  assert.equal(ntsViaFlag.shapes, 0);
  assert.equal(ntsViaFlag.skipped.length, 5);
  assert.ok(ntsViaFlag.warnings.some((w) => /NOT TO SCALE/i.test(w)));

  const ntsViaList = buildSheetDxf(syntheticMsqPlan({ nts_sheets: ["SYNTHETIC-A101.pdf#1"], upp: 0 }), { profile: "measuresquare" });
  assert.equal(ntsViaList.skipped_sheet, true);
  assert.ok(ntsViaList.warnings.some((w) => /NOT TO SCALE/i.test(w)));
});

test("polylabel places visual center strictly inside concave L-shapes and outside centered holes", () => {
  const lShape: [number, number][] = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 30], [0, 30]];
  const ptL = polylabel(lShape);
  assert.ok(pointInRing(ptL, lShape), "polylabel inside L-shape");

  const outer: [number, number][] = [[0, 0], [30, 0], [30, 20], [0, 20]];
  const hole: [number, number][] = [[10, 5], [20, 5], [20, 15], [10, 15]];
  const ptH = polylabel(outer, [hole]);
  assert.ok(pointInRing(ptH, outer), "polylabel inside outer ring");
  assert.ok(!pointInRing(ptH, hole), "polylabel outside centered hole");
});

test("demo/measuresquare-synthetic-sample.dxf matches buildSheetDxf(syntheticMsqPlan(), { profile: 'measuresquare' })", () => {
  const samplePath = fileURLToPath(new URL("../../demo/measuresquare-synthetic-sample.dxf", import.meta.url));
  const disk = readFileSync(samplePath, "utf8");
  const expected = buildSheetDxf(syntheticMsqPlan(), { profile: "measuresquare" }).dxf;
  assert.equal(disk, expected, "committed synthetic sample DXF is up to date");
});

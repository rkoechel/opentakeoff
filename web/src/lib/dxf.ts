// DXF export — the takeoff's geometry as native CAD entities, so a marked
// floor lands in AutoCAD (or any DXF reader) as real polylines on named
// layers, not as a picture. One file per sheet: a sheet IS a drawing.
//
// Coordinates: the sheet's own frame, in real units. verts_norm normalizes
// against the pdf.js viewport at RENDER_SCALE (`dims`, the same frame
// computeShapeMetrics prices against), and `upp` is feet per px at that same
// baseline — so x = nx·w·upp, y = (1−ny)·h·upp puts the origin at the sheet's
// BOTTOM-left with Y up (CAD convention; the sheet's Y grows downward), and a
// polygon's area here equals its area in the Report to rounding. Feet by
// default ($INSUNITS 2); `units: "m"` writes metres ($INSUNITS 6).
//
// Layers carry the finish: `OT-<TAG>` for floor rings, with role suffixes
// (-DEDUCT, -HOLE, -WALL, -LINEAR, -COUNT) so a CAD user can isolate any
// bucket with one layer filter. Each condition gets its own ACI color; the
// suffix layers share it. Room labels (#112) land as TEXT on OT-LABELS at the
// ring's centroid. A deduct that was reconciled INTO a parent as a hole
// (cuts_shape_id) is skipped — its ring already ships as that parent's -HOLE.
//
// Format: DXF R2000 (AC1015) — the oldest version that carries LWPOLYLINE,
// and the one every reader from AutoCAD 2000 to LibreCAD accepts. R2000
// wants handles on every table, record, block and entity, a root dictionary,
// and a plot-style placeholder for the layer table; all of that is written
// here so the file passes a strict audit (ezdxf's), not just AutoCAD's
// lenient loader. Pure: no DOM, no React — node tests and the MCP server
// both call it.

import { flattenCurve } from "./curve.js";

export interface DxfShape {
  id: string;
  sheet_id: string;
  condition_id: string;
  measure_role: "floor_area" | "deduct" | "surface_area" | "linear" | "count" | string;
  verts_norm: [number, number][];
  verts_norm_holes?: [number, number][][];
  curved?: boolean;
  cuts_shape_id?: string;
  label?: string;
  /** AI Finish-TBD flag ("tbd") carried from annotations.json. */
  finishStatus?: string;
}

export interface DxfCondition {
  id: string;
  finish_tag?: string;
  name?: string;
  /** AI Finish-TBD flag ("tbd") carried from annotations.json. */
  finishStatus?: string;
}

export interface DxfSheetInput {
  sheet_id: string;
  /** Human sheet name for the header comment (title-block number, tab label). */
  label?: string;
  /** Logical image size — pdf.js viewport at RENDER_SCALE, the verts_norm frame. */
  dims: { w: number; h: number };
  /** Feet per px at that same frame. */
  upp: number;
  shapes: DxfShape[];
  conditions: DxfCondition[];
  /** Scale confirmation state (`false` = agent-set, awaiting human confirmation). */
  scale_confirmed?: boolean;
  /** Scale provenance (e.g. "detected", "calibrated", "standard"). */
  scale_source?: string;
  /** True when this sheet is marked NOT TO SCALE (NTS). */
  nts?: boolean;
  /** Optional document-level `nts_sheets` list; checked against `sheet_id`. */
  nts_sheets?: readonly string[];
  /** AI draft status (e.g. "draft" | "approved"). */
  status?: "draft" | "approved" | string;
}

export type DxfProfile = "cad" | "measuresquare";
export type DxfUnits = "ft" | "in" | "m";

export interface DxfOptions {
  /** Export profile. Default "cad" preserves legacy layer names and centroid labels. */
  profile?: DxfProfile;
  /** Output units. Feet (default, $INSUNITS=2), inches ($INSUNITS=1), or metres ($INSUNITS=6). */
  units?: DxfUnits;
  /** Room-label text height in output units (default 1 ft / 12 in / 0.3 m). */
  text_height?: number;
  /** In "measuresquare" profile, emit uniform closed room outlines on OT-ROOMS-CLEAN (default true). */
  include_clean_room_layer?: boolean;
  /** In "measuresquare" profile, emit a 20'-0" scale reference bar on OT-SCALE-REF (default true). */
  include_scale_bar?: boolean;
}

export interface DxfBuild {
  dxf: string;
  /** Layer names in table order (excluding "0"). */
  layers: string[];
  /** Entities written to model space (polylines, lines, circles, texts). */
  entities: number;
  /** Shapes that produced at least one entity. */
  shapes: number;
  /** Shapes left out, with the reason — a DXF that silently drops a ring is a lie. */
  skipped: { id: string; reason: string }[];
  /** Model-space extents in output units, or null when nothing was written. */
  extents: { min: [number, number]; max: [number, number] } | null;
  /** Non-fatal export warnings (e.g. NTS sheet skipped, unconfirmed scale). */
  warnings: string[];
  /** True when the entire sheet was skipped (e.g. NTS in measuresquare profile). */
  skipped_sheet?: boolean;
}

/** First line of every DXF this module writes — the authorship stamp the MCP
 * overwrite guard (safewrite.ts) recognizes, and plain provenance. */
export const DXF_STAMP = "OpenTakeoff DXF export";
export const DXF_MIME = "application/dxf";
export const SCALE_UNCONFIRMED_STAMP = "SCALE UNCONFIRMED — VERIFY BEFORE ESTIMATING";

const FT_PER_M = 1 / 0.3048;

// ACI palette per condition — distinct, all visible on black and white
// model space. Index 7 (white/black) deliberately absent from the cycle.
const CONDITION_COLORS = [5, 3, 1, 2, 4, 6, 30, 40, 90, 150, 200, 210, 32, 92, 172, 12];
const COLOR_LABELS = 7;
const COLOR_HOLE = 8;
const COLOR_TBD = 30;
const COLOR_ROOMS_CLEAN = 7;
const COLOR_SCALE_REF = 1;
const COLOR_NOTES = 30;

function sanitizeDxfTag(tag: string | undefined | null): string {
  let base = String(tag ?? "").trim().replace(/[<>\/\\":;?*|,=`]+/g, "-").replace(/\s+/g, " ").replace(/-{2,}/g, "-").replace(/^-|-$/g, "").toUpperCase();
  if (!base) base = "UNTAGGED";
  if (base.length > 48) base = base.slice(0, 48).replace(/-$/, "");
  return base;
}

/** A finish tag as a DXF layer name: the characters R2000 forbids in symbol
 * names (<>/\":;?*|,=`) become "-", runs collapse, upper-cased, capped, and an
 * empty tag lands on UNTAGGED rather than on layer "0" (which would hide the
 * takeoff among the plan's own linework). */
export function dxfLayerName(tag: string | undefined | null, suffix?: string): string {
  const base = sanitizeDxfTag(tag);
  return suffix ? `OT-${base}-${suffix}` : `OT-${base}`;
}

function dxfMsLayerName(bucket: string, tag: string | undefined | null): string {
  return `OT-${bucket}-${sanitizeDxfTag(tag)}`;
}

function isFinishTbd(shape: DxfShape, cond: DxfCondition | undefined): boolean {
  if (shape.finishStatus === "tbd" || cond?.finishStatus === "tbd") return true;
  return String(cond?.finish_tag ?? "").trim().toUpperCase() === "FINISH-TBD";
}

// ---------------------------------------------------------------------------
// writer

const fmt = (v: number): string => {
  const r = Math.round(v * 10000) / 10000;
  return (Object.is(r, -0) ? 0 : r).toString();
};

class Dxf {
  private out: string[] = [];
  private seed = 0x20;
  handle(): string { return (this.seed++).toString(16).toUpperCase(); }
  peek(): string { return this.seed.toString(16).toUpperCase(); }
  add(code: number | string, value: string | number): void { this.out.push(String(code), String(value)); }
  text(): string { return this.out.join("\n") + "\n"; }
}

function polygonCentroid(pts: [number, number][]): [number, number] {
  let a = 0, cx = 0, cy = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
    const cross = x0 * y1 - x1 * y0;
    a += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-12) {
    // degenerate — fall back to the vertex mean so the label still lands
    return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
  }
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}

function pointInRing(px: number, py: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointToSegDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  let x = ax, y = ay;
  let dx = bx - ax, dy = by - ay;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    if (t > 1) { x = bx; y = by; }
    else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = px - x; dy = py - y;
  return dx * dx + dy * dy;
}

function signedDistToPolygon(px: number, py: number, outer: readonly [number, number][], holes: readonly (readonly [number, number][])[]): number {
  let inside = pointInRing(px, py, outer);
  if (inside) {
    for (const h of holes) {
      if (pointInRing(px, py, h)) { inside = false; break; }
    }
  }
  let minDistSq = Infinity;
  const scanRing = (ring: readonly [number, number][]) => {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const d = pointToSegDistSq(px, py, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
      if (d < minDistSq) minDistSq = d;
    }
  };
  scanRing(outer);
  for (const h of holes) scanRing(h);
  return (inside ? 1 : -1) * Math.sqrt(minDistSq);
}

interface PolyCell { x: number; y: number; h: number; d: number; max: number }

class MaxCellHeap {
  private items: PolyCell[] = [];
  get size(): number { return this.items.length; }
  push(c: PolyCell): void {
    const a = this.items;
    a.push(c);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].max >= a[i].max) break;
      const tmp = a[p]; a[p] = a[i]; a[i] = tmp;
      i = p;
    }
  }
  pop(): PolyCell | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      const n = a.length;
      while (true) {
        const l = i * 2 + 1, r = l + 1;
        let best = i;
        if (l < n && a[l].max > a[best].max) best = l;
        if (r < n && a[r].max > a[best].max) best = r;
        if (best === i) break;
        const tmp = a[i]; a[i] = a[best]; a[best] = tmp;
        i = best;
      }
    }
    return top;
  }
}

function makeCell(x: number, y: number, h: number, outer: readonly [number, number][], holes: readonly (readonly [number, number][])[]): PolyCell {
  const d = signedDistToPolygon(x, y, outer, holes);
  return { x, y, h, d, max: d + h * Math.SQRT2 };
}

/** Pole of inaccessibility (visual center) of a polygon with optional holes.
 * Guaranteed to land inside `outer` and outside every hole for any non-degenerate
 * ring, so labels in L-shaped rooms and rooms with column islands stay legible. */
export function polylabel(
  outer: [number, number][],
  holes: [number, number][][] = [],
  precision?: number,
): [number, number] {
  if (outer.length === 0) return [0, 0];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const minDim = Math.min(width, height);
  if (!(minDim > 0)) return [minX, minY];

  const cellSize = Math.max(minDim, Math.max(width, height) / 64);
  const half = cellSize / 2;
  const eps = precision ?? Math.max(minDim * 1e-4, 1e-6);

  const [cx, cy] = polygonCentroid(outer);
  let best = makeCell(cx, cy, 0, outer, holes);
  const bboxCenter = makeCell(minX + width / 2, minY + height / 2, 0, outer, holes);
  if (bboxCenter.d > best.d) best = bboxCenter;

  const queue = new MaxCellHeap();
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) {
      queue.push(makeCell(x + half, y + half, half, outer, holes));
    }
  }

  let iter = 0;
  while (queue.size > 0 && iter++ < 4096) {
    const cell = queue.pop()!;
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= eps) continue;
    const h = cell.h / 2;
    queue.push(makeCell(cell.x - h, cell.y - h, h, outer, holes));
    queue.push(makeCell(cell.x + h, cell.y - h, h, outer, holes));
    queue.push(makeCell(cell.x - h, cell.y + h, h, outer, holes));
    queue.push(makeCell(cell.x + h, cell.y + h, h, outer, holes));
  }
  return [best.x, best.y];
}

export function buildSheetDxf(sheet: DxfSheetInput, opts: DxfOptions = {}): DxfBuild {
  const profile: DxfProfile = opts.profile === "measuresquare" ? "measuresquare" : "cad";
  const isMsq = profile === "measuresquare";
  const units: DxfUnits = opts.units === "m" ? "m" : opts.units === "in" ? "in" : "ft";
  const k = units === "m" ? 1 / FT_PER_M : units === "in" ? 12 : 1; // output units per foot
  const unitLabel = units === "m" ? "metres" : units === "in" ? "inches" : "feet";
  const insunits = units === "m" ? 6 : units === "in" ? 1 : 2;
  const textH = opts.text_height ?? (units === "m" ? 0.3 : units === "in" ? 12 : 1);
  const warnings: string[] = [];

  const isNts = sheet.nts === true || (Array.isArray(sheet.nts_sheets) && sheet.nts_sheets.includes(sheet.sheet_id));
  if (isMsq && isNts) {
    const skipped = sheet.shapes
      .filter((s) => s.sheet_id === sheet.sheet_id)
      .map((s) => ({ id: s.id, reason: "sheet is marked NOT TO SCALE (NTS)" }));
    warnings.push(`Sheet ${sheet.label || sheet.sheet_id} is marked NOT TO SCALE (NTS) — skipped from MeasureSquare DXF export.`);
    return { dxf: "", layers: [], entities: 0, shapes: 0, skipped, extents: null, warnings, skipped_sheet: true };
  }

  const { w, h } = sheet.dims;
  const upp = sheet.upp;
  if (!(w > 0) || !(h > 0)) throw new Error(`DXF: sheet ${sheet.sheet_id} has no image dimensions`);
  if (!(upp > 0)) throw new Error(`DXF: sheet ${sheet.sheet_id} has no scale — set the scale before exporting to CAD`);

  const toXY = ([nx, ny]: [number, number]): [number, number] => [nx * w * upp * k, (1 - ny) * h * upp * k];
  const toPx = ([nx, ny]: [number, number]): [number, number] => [nx * w, ny * h];
  const fromPx = ([px, py]: [number, number]): [number, number] => [px * upp * k, (h - py) * upp * k];

  const condById = new Map(sheet.conditions.map((c) => [c.id, c]));
  const condColor = new Map<string, number>();
  sheet.conditions.forEach((c, i) => condColor.set(c.id, CONDITION_COLORS[i % CONDITION_COLORS.length]));

  // Pass 1 — resolve every shape on this sheet into entities, collecting the
  // layer set first (the LAYER table precedes ENTITIES in the file).
  type Ent =
    | { kind: "lwpoly"; layer: string; pts: [number, number][]; closed: boolean }
    | { kind: "line"; layer: string; a: [number, number]; b: [number, number] }
    | { kind: "circle"; layer: string; c: [number, number]; r: number }
    | { kind: "text"; layer: string; at: [number, number]; text: string; height: number; align?: "center" | "left" };
  const ents: Ent[] = [];
  const layers = new Map<string, number>();   // name → ACI color, insertion-ordered
  const useLayer = (name: string, color: number) => { if (!layers.has(name)) layers.set(name, color); return name; };
  const skipped: DxfBuild["skipped"] = [];
  let shapesOut = 0;
  const ext = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const grow = ([x, y]: [number, number]) => { if (x < ext.minX) ext.minX = x; if (x > ext.maxX) ext.maxX = x; if (y < ext.minY) ext.minY = y; if (y > ext.maxY) ext.maxY = y; };
  const includeCleanRoomLayer = isMsq && opts.include_clean_room_layer !== false;
  const includeScaleBar = isMsq && opts.include_scale_bar !== false;

  for (const s of sheet.shapes) {
    if (s.sheet_id !== sheet.sheet_id) continue;
    const cond = condById.get(s.condition_id);
    const tag = cond?.finish_tag || cond?.name || "";
    const color = condColor.get(s.condition_id) ?? COLOR_LABELS;
    const tbd = isMsq && isFinishTbd(s, cond);
    const verts = Array.isArray(s.verts_norm) ? s.verts_norm : [];
    const role = s.measure_role;
    const before = ents.length;

    if (role === "count") {
      const c = verts[0];
      if (!c) { skipped.push({ id: s.id, reason: "count mark without a position" }); continue; }
      const at = toXY(c);
      const layer = useLayer(isMsq ? dxfMsLayerName("CNT", tag) : dxfLayerName(tag, "COUNT"), color);
      ents.push({ kind: "circle", layer, c: at, r: 0.5 * k });
      grow([at[0] - 0.5 * k, at[1] - 0.5 * k]); grow([at[0] + 0.5 * k, at[1] + 0.5 * k]);
    } else if (role === "surface_area" || role === "linear") {
      if (verts.length < 2) { skipped.push({ id: s.id, reason: `${role} shape with fewer than 2 vertices` }); continue; }
      const px = verts.map(toPx);
      const run = role === "linear" && s.curved ? flattenCurve(px) : px;
      const pts = run.map(fromPx);
      pts.forEach(grow);
      const layer = isMsq
        ? useLayer(dxfMsLayerName(role === "linear" ? "BASE" : "WALL", tag), color)
        : useLayer(dxfLayerName(tag, role === "linear" ? "LINEAR" : "WALL"), color);
      ents.push({ kind: "lwpoly", layer, pts, closed: false });
    } else if (role === "floor_area" || role === "deduct") {
      if (role === "deduct" && s.cuts_shape_id) { skipped.push({ id: s.id, reason: `deduct reconciled into ${s.cuts_shape_id} — ships as that ring's hole` }); continue; }
      if (verts.length < 3) { skipped.push({ id: s.id, reason: `${role} ring with fewer than 3 vertices` }); continue; }
      const pts = verts.map(toXY);
      pts.forEach(grow);
      const layer = isMsq
        ? (role === "deduct"
            ? useLayer(dxfMsLayerName("DEDUCT", tag), color)
            : tbd
              ? useLayer("OT-FLR-TBD", COLOR_TBD)
              : useLayer(dxfMsLayerName("FLR", tag), color))
        : useLayer(role === "deduct" ? dxfLayerName(tag, "DEDUCT") : dxfLayerName(tag), color);
      ents.push({ kind: "lwpoly", layer, pts, closed: true });
      if (includeCleanRoomLayer && role === "floor_area") {
        ents.push({ kind: "lwpoly", layer: useLayer("OT-ROOMS-CLEAN", COLOR_ROOMS_CLEAN), pts, closed: true });
      }
      const holePts: [number, number][][] = [];
      for (const ring of s.verts_norm_holes || []) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const hp = ring.map(toXY);
        hp.forEach(grow);
        holePts.push(hp);
        const holeLayer = isMsq
          ? useLayer(tbd ? "OT-HOLE-TBD" : dxfMsLayerName("HOLE", tag), COLOR_HOLE)
          : useLayer(dxfLayerName(tag, "HOLE"), COLOR_HOLE);
        ents.push({ kind: "lwpoly", layer: holeLayer, pts: hp, closed: true });
        if (includeCleanRoomLayer && role === "floor_area") {
          ents.push({ kind: "lwpoly", layer: useLayer("OT-ROOMS-CLEAN", COLOR_ROOMS_CLEAN), pts: hp, closed: true });
        }
      }
      if (role === "floor_area" && s.label && String(s.label).trim()) {
        const at = isMsq ? polylabel(pts, holePts) : polygonCentroid(pts);
        ents.push({ kind: "text", layer: useLayer("OT-LABELS", COLOR_LABELS), at, text: String(s.label).trim(), height: textH });
      }
    } else {
      skipped.push({ id: s.id, reason: `unknown measure_role "${role}"` });
      continue;
    }
    if (ents.length > before) shapesOut++;
  }

  if (isMsq) {
    const geomHasExt = Number.isFinite(ext.minX);
    const barX = geomHasExt ? ext.minX : 2 * k;
    const barY = geomHasExt ? ext.minY - 4 * k : 2 * k;
    const barLen = 20 * k; // 20'-0" scale check bar

    if (includeScaleBar) {
      const scaleLayer = useLayer("OT-SCALE-REF", COLOR_SCALE_REF);
      const tick = 0.5 * k;
      ents.push({ kind: "line", layer: scaleLayer, a: [barX, barY], b: [barX + barLen, barY] });
      ents.push({ kind: "line", layer: scaleLayer, a: [barX, barY - tick], b: [barX, barY + tick] });
      ents.push({ kind: "line", layer: scaleLayer, a: [barX + barLen, barY - tick], b: [barX + barLen, barY + tick] });
      const barLabel = units === "in" ? `20'-0" (240") SCALE CHECK` : units === "m" ? `6.096m (20'-0") SCALE CHECK` : `20'-0" SCALE CHECK`;
      ents.push({ kind: "text", layer: scaleLayer, at: [barX + barLen / 2, barY + 1.2 * k], text: barLabel, height: 0.75 * k });
      grow([barX, barY - tick]);
      grow([barX + barLen, barY + 1.2 * k]);
    }

    const notesLayer = useLayer("OT-NOTES", COLOR_NOTES);
    const noteY = barY - 2 * k;
    const metaText = `SHEET ${sheet.label || sheet.sheet_id} — UNITS: ${unitLabel.toUpperCase()} — PROFILE: MEASURESQUARE`;
    ents.push({ kind: "text", layer: notesLayer, at: [barX, noteY], text: metaText, height: 0.75 * k, align: "left" });
    grow([barX, noteY]);
    grow([barX + barLen, noteY + 0.75 * k]);

    const scaleUnconfirmed = sheet.scale_confirmed === false || sheet.status === "draft";
    if (scaleUnconfirmed) {
      const warnY = noteY - 1.6 * k;
      ents.push({ kind: "text", layer: notesLayer, at: [barX, warnY], text: SCALE_UNCONFIRMED_STAMP, height: 1 * k, align: "left" });
      grow([barX, warnY]);
      grow([barX + barLen, warnY + 1 * k]);
      warnings.push(SCALE_UNCONFIRMED_STAMP);
    }
  }

  const hasExt = Number.isFinite(ext.minX);
  const extents: DxfBuild["extents"] = hasExt ? { min: [ext.minX, ext.minY], max: [ext.maxX, ext.maxY] } : null;

  // Pass 2 — write. Handles first for the records other records point at.
  const d = new Dxf();
  const H = {
    vportTbl: d.handle(), vportActive: d.handle(),
    ltypeTbl: d.handle(), ltByBlock: d.handle(), ltByLayer: d.handle(), ltCont: d.handle(),
    layerTbl: d.handle(), layer0: d.handle(),
    styleTbl: d.handle(), styleStd: d.handle(),
    viewTbl: d.handle(), ucsTbl: d.handle(),
    appidTbl: d.handle(), appidAcad: d.handle(),
    dimTbl: d.handle(), dimStd: d.handle(),
    brTbl: d.handle(), brModel: d.handle(), brPaper: d.handle(),
    blkModel: d.handle(), endModel: d.handle(), blkPaper: d.handle(), endPaper: d.handle(),
    rootDict: d.handle(), groupDict: d.handle(), plotDict: d.handle(), plotPlaceholder: d.handle(),
  };
  const layerHandles = new Map<string, string>();
  for (const name of layers.keys()) layerHandles.set(name, d.handle());
  const entHandles = ents.map(() => d.handle());

  // comment stamp — first line, so a 4 KB head read identifies our own file
  const stamp = isMsq
    ? `${DXF_STAMP} — sheet ${sheet.label || sheet.sheet_id} — profile measuresquare — units ${unitLabel} — origin bottom-left of sheet, Y up`
    : `${DXF_STAMP} — sheet ${sheet.label || sheet.sheet_id} — units ${unitLabel} — origin bottom-left of sheet, Y up`;
  d.add(999, stamp);

  // HEADER
  d.add(0, "SECTION"); d.add(2, "HEADER");
  d.add(9, "$ACADVER"); d.add(1, "AC1015");
  d.add(9, "$HANDSEED"); d.add(5, d.peek());
  d.add(9, "$INSUNITS"); d.add(70, insunits);
  d.add(9, "$MEASUREMENT"); d.add(70, units === "m" ? 1 : 0);
  d.add(9, "$LUNITS"); d.add(70, units === "m" ? 2 : 4);
  d.add(9, "$EXTMIN"); d.add(10, fmt(hasExt ? ext.minX : 0)); d.add(20, fmt(hasExt ? ext.minY : 0)); d.add(30, 0);
  d.add(9, "$EXTMAX"); d.add(10, fmt(hasExt ? ext.maxX : w * upp * k)); d.add(20, fmt(hasExt ? ext.maxY : h * upp * k)); d.add(30, 0);
  d.add(9, "$LIMMIN"); d.add(10, 0); d.add(20, 0);
  d.add(9, "$LIMMAX"); d.add(10, fmt(w * upp * k)); d.add(20, fmt(h * upp * k));
  d.add(9, "$CLAYER"); d.add(8, "0");
  d.add(9, "$PDMODE"); d.add(70, 0);
  d.add(0, "ENDSEC");

  // CLASSES (empty — nothing here needs a custom class)
  d.add(0, "SECTION"); d.add(2, "CLASSES"); d.add(0, "ENDSEC");

  // TABLES
  d.add(0, "SECTION"); d.add(2, "TABLES");
  const table = (name: string, handle: string, count: number) => {
    d.add(0, "TABLE"); d.add(2, name); d.add(5, handle); d.add(330, "0"); d.add(100, "AcDbSymbolTable"); d.add(70, count);
  };
  const record = (type: string, handle: string, owner: string, sub: string) => {
    d.add(0, type); d.add(5, handle); d.add(330, owner); d.add(100, "AcDbSymbolTableRecord"); d.add(100, sub);
  };
  const endtab = () => d.add(0, "ENDTAB");

  // VPORT — one *Active viewport centred on the drawing so "open" shows the takeoff
  table("VPORT", H.vportTbl, 1);
  record("VPORT", H.vportActive, H.vportTbl, "AcDbViewportTableRecord");
  d.add(2, "*Active"); d.add(70, 0);
  d.add(10, 0); d.add(20, 0); d.add(11, 1); d.add(21, 1);
  const cx = hasExt ? (ext.minX + ext.maxX) / 2 : (w * upp * k) / 2;
  const cy = hasExt ? (ext.minY + ext.maxY) / 2 : (h * upp * k) / 2;
  const vh = hasExt ? Math.max(ext.maxY - ext.minY, (ext.maxX - ext.minX) / 1.6, 1) * 1.1 : h * upp * k;
  d.add(12, fmt(cx)); d.add(22, fmt(cy));
  d.add(13, 0); d.add(23, 0); d.add(14, 10); d.add(24, 10); d.add(15, 10); d.add(25, 10);
  d.add(16, 0); d.add(26, 0); d.add(36, 1); d.add(17, 0); d.add(27, 0); d.add(37, 0);
  d.add(40, fmt(vh)); d.add(41, 1.6); d.add(42, 50); d.add(43, 0); d.add(44, 0); d.add(50, 0); d.add(51, 0);
  d.add(71, 0); d.add(72, 100); d.add(73, 1); d.add(74, 3); d.add(75, 0); d.add(76, 0); d.add(77, 0); d.add(78, 0);
  endtab();

  table("LTYPE", H.ltypeTbl, 3);
  for (const [hd, name, desc] of [[H.ltByBlock, "ByBlock", ""], [H.ltByLayer, "ByLayer", ""], [H.ltCont, "Continuous", "Solid line"]] as const) {
    record("LTYPE", hd, H.ltypeTbl, "AcDbLinetypeTableRecord");
    d.add(2, name); d.add(70, 0); d.add(3, desc); d.add(72, 65); d.add(73, 0); d.add(40, 0);
  }
  endtab();

  table("LAYER", H.layerTbl, layers.size + 1);
  const layerRec = (hd: string, name: string, color: number) => {
    record("LAYER", hd, H.layerTbl, "AcDbLayerTableRecord");
    d.add(2, name); d.add(70, 0); d.add(62, color); d.add(6, "Continuous"); d.add(370, -3); d.add(390, H.plotPlaceholder);
  };
  layerRec(H.layer0, "0", 7);
  for (const [name, color] of layers) layerRec(layerHandles.get(name)!, name, color);
  endtab();

  table("STYLE", H.styleTbl, 1);
  record("STYLE", H.styleStd, H.styleTbl, "AcDbTextStyleTableRecord");
  d.add(2, "Standard"); d.add(70, 0); d.add(40, 0); d.add(41, 1); d.add(50, 0); d.add(71, 0); d.add(42, 0.2); d.add(3, "txt"); d.add(4, "");
  endtab();

  table("VIEW", H.viewTbl, 0); endtab();
  table("UCS", H.ucsTbl, 0); endtab();

  table("APPID", H.appidTbl, 1);
  record("APPID", H.appidAcad, H.appidTbl, "AcDbRegAppTableRecord");
  d.add(2, "ACAD"); d.add(70, 0);
  endtab();

  // DIMSTYLE — the table record's handle rides group 105, not 5
  d.add(0, "TABLE"); d.add(2, "DIMSTYLE"); d.add(5, H.dimTbl); d.add(330, "0"); d.add(100, "AcDbSymbolTable"); d.add(70, 1); d.add(100, "AcDbDimStyleTable");
  d.add(0, "DIMSTYLE"); d.add(105, H.dimStd); d.add(330, H.dimTbl); d.add(100, "AcDbSymbolTableRecord"); d.add(100, "AcDbDimStyleTableRecord");
  d.add(2, "Standard"); d.add(70, 0); d.add(340, H.styleStd);
  endtab();

  table("BLOCK_RECORD", H.brTbl, 2);
  for (const [hd, name] of [[H.brModel, "*Model_Space"], [H.brPaper, "*Paper_Space"]] as const) {
    record("BLOCK_RECORD", hd, H.brTbl, "AcDbBlockTableRecord");
    d.add(2, name); d.add(340, "0");
  }
  endtab();
  d.add(0, "ENDSEC");

  // BLOCKS — the two mandatory layout blocks, empty
  d.add(0, "SECTION"); d.add(2, "BLOCKS");
  const block = (name: string, br: string, begin: string, end: string, paper: boolean) => {
    d.add(0, "BLOCK"); d.add(5, begin); d.add(330, br); d.add(100, "AcDbEntity"); if (paper) d.add(67, 1); d.add(8, "0"); d.add(100, "AcDbBlockBegin");
    d.add(2, name); d.add(70, 0); d.add(10, 0); d.add(20, 0); d.add(30, 0); d.add(3, name); d.add(1, "");
    d.add(0, "ENDBLK"); d.add(5, end); d.add(330, br); d.add(100, "AcDbEntity"); if (paper) d.add(67, 1); d.add(8, "0"); d.add(100, "AcDbBlockEnd");
  };
  block("*Model_Space", H.brModel, H.blkModel, H.endModel, false);
  block("*Paper_Space", H.brPaper, H.blkPaper, H.endPaper, true);
  d.add(0, "ENDSEC");

  // ENTITIES — model space
  d.add(0, "SECTION"); d.add(2, "ENTITIES");
  ents.forEach((e, i) => {
    const hd = entHandles[i];
    if (e.kind === "lwpoly") {
      d.add(0, "LWPOLYLINE"); d.add(5, hd); d.add(330, H.brModel); d.add(100, "AcDbEntity"); d.add(8, e.layer); d.add(100, "AcDbPolyline");
      d.add(90, e.pts.length); d.add(70, e.closed ? 1 : 0); d.add(43, 0);
      for (const [x, y] of e.pts) { d.add(10, fmt(x)); d.add(20, fmt(y)); }
    } else if (e.kind === "line") {
      d.add(0, "LINE"); d.add(5, hd); d.add(330, H.brModel); d.add(100, "AcDbEntity"); d.add(8, e.layer); d.add(100, "AcDbLine");
      d.add(10, fmt(e.a[0])); d.add(20, fmt(e.a[1])); d.add(30, 0);
      d.add(11, fmt(e.b[0])); d.add(21, fmt(e.b[1])); d.add(31, 0);
    } else if (e.kind === "circle") {
      d.add(0, "CIRCLE"); d.add(5, hd); d.add(330, H.brModel); d.add(100, "AcDbEntity"); d.add(8, e.layer); d.add(100, "AcDbCircle");
      d.add(10, fmt(e.c[0])); d.add(20, fmt(e.c[1])); d.add(30, 0); d.add(40, fmt(e.r));
    } else {
      d.add(0, "TEXT"); d.add(5, hd); d.add(330, H.brModel); d.add(100, "AcDbEntity"); d.add(8, e.layer); d.add(100, "AcDbText");
      d.add(10, fmt(e.at[0])); d.add(20, fmt(e.at[1])); d.add(30, 0); d.add(40, fmt(e.height)); d.add(1, e.text.replace(/[\r\n]+/g, " "));
      if (e.align === "left") {
        d.add(100, "AcDbText"); d.add(73, 0);
      } else {
        d.add(72, 1); d.add(11, fmt(e.at[0])); d.add(21, fmt(e.at[1])); d.add(31, 0);
        d.add(100, "AcDbText"); d.add(73, 2);
      }
    }
  });
  d.add(0, "ENDSEC");

  // OBJECTS — root dictionary, the group dictionary, and the plot-style
  // placeholder the layer records point at
  d.add(0, "SECTION"); d.add(2, "OBJECTS");
  d.add(0, "DICTIONARY"); d.add(5, H.rootDict); d.add(330, "0"); d.add(100, "AcDbDictionary"); d.add(281, 1);
  d.add(3, "ACAD_GROUP"); d.add(350, H.groupDict);
  d.add(3, "ACAD_PLOTSTYLENAME"); d.add(350, H.plotDict);
  d.add(0, "DICTIONARY"); d.add(5, H.groupDict); d.add(330, H.rootDict); d.add(100, "AcDbDictionary"); d.add(281, 1);
  d.add(0, "ACDBDICTIONARYWDFLT"); d.add(5, H.plotDict); d.add(330, H.rootDict); d.add(100, "AcDbDictionary"); d.add(281, 1);
  d.add(3, "Normal"); d.add(350, H.plotPlaceholder); d.add(100, "AcDbDictionaryWithDefault"); d.add(340, H.plotPlaceholder);
  d.add(0, "ACDBPLACEHOLDER"); d.add(5, H.plotPlaceholder); d.add(330, H.plotDict);
  d.add(0, "ENDSEC");
  d.add(0, "EOF");

  return { dxf: d.text(), layers: [...layers.keys()], entities: ents.length, shapes: shapesOut, skipped, extents, warnings };
}

/** File name for a sheet's DXF: `<project>_<sheet>.dxf`, filesystem-safe. */
export function dxfFileName(base: string, sheetLabel: string): string {
  const clean = (s: string) => String(s || "").trim().replace(/[\/\\:*?"<>|]+/g, "-").replace(/\s+/g, " ").replace(/^\.+/, "");
  const b = clean(base) || "takeoff";
  const s = clean(sheetLabel);
  return s ? `${b}_${s}.dxf` : `${b}.dxf`;
}

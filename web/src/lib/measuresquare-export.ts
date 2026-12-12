// MeasureSquare 8 export bundle (PR 2 of Route A) — pure TypeScript, zero DOM,
// zero React, zero secrets. Zips per-sheet MeasureSquare-profile DXF R2000
// drawings (from dxf.ts) together with:
//   - products_measuresquare.xlsx (MeasureSquare 8 Product Database workbook
//     with Row-1 header comments, zipped via fflate)
//   - rooms_summary.csv (room & base reconciliation schedule matching Report
//     area/perimeter metrics, carrying draft/unconfirmed-scale and AI-base flags)
//   - README-IMPORT.txt (3-step estimator import instructions + active warnings)
//   - manifest.json (structured export summary)
//
// Clean-room implementation using only public DXF R2000 / OOXML / MeasureSquare
// documentation and FLOOR360 Takeoff's own geometry model.

import { zipSync, strToU8 } from "fflate";
import {
  buildSheetDxf,
  dxfFileName,
  SCALE_UNCONFIRMED_STAMP,
  type DxfCondition,
  type DxfOptions,
  type DxfShape,
  type DxfUnits,
} from "./dxf.ts";
import { closedMetrics } from "./geometry.js";
import { computeShapeMetrics } from "./shapeMetrics.js";

export const MSQ_BUNDLE_MIME = "application/zip";
export const MSQ_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// ---------------------------------------------------------------------------
// MeasureSquare 8 Product Database Excel template constants
//
// STATUS: UNVERIFIED until template export.
//
// MeasureSquare 8 Commercial ("Project Items -> Import/Export -> Import
// MeasureSquare Excel File") matches columns using Row-1 header cells and
// their attached Excel cell comments. The sheet names and column/comment keys
// below are best-known values from public MeasureSquare 8 documentation.
// Once Ryan or Deployment exports one blank Product Database .xlsx from
// FLOOR360's installed MeasureSquare 8 build, swap any differing header strings
// or comment keys in this single table.

export type MsqProductSheetName = "Roll" | "Tile" | "Linear" | "Count" | "Area";

export type MsqProductField =
  | "name"
  | "sku"
  | "trade"
  | "unit"
  | "roll_width_ft"
  | "roll_length_ft"
  | "pattern_repeat_in"
  | "tile_width_in"
  | "tile_length_in"
  | "box_coverage_sf"
  | "height_ft"
  | "waste_pct"
  | "color"
  | "path";

export interface MsqTemplateColumn {
  readonly header: string;
  readonly comment: string;
  readonly field: MsqProductField;
}

export const MSQ_PRODUCT_TEMPLATE: {
  readonly status: "UNVERIFIED until template export";
  readonly sheets: Readonly<Record<MsqProductSheetName, readonly MsqTemplateColumn[]>>;
} = {
  status: "UNVERIFIED until template export",
  sheets: {
    Roll: [
      { header: "Name", comment: "ProductName", field: "name" },
      { header: "SKU", comment: "ItemNumber", field: "sku" },
      { header: "Trade", comment: "Trade", field: "trade" },
      { header: "Unit", comment: "Unit", field: "unit" },
      { header: "Width (ft)", comment: "RollWidth", field: "roll_width_ft" },
      { header: "Length (ft)", comment: "RollLength", field: "roll_length_ft" },
      { header: "Pattern Repeat (in)", comment: "PatternRepeat", field: "pattern_repeat_in" },
      { header: "Waste (%)", comment: "WasteAddon", field: "waste_pct" },
      { header: "Color", comment: "Color", field: "color" },
      { header: "Path", comment: "ProductPath", field: "path" },
    ],
    Tile: [
      { header: "Name", comment: "ProductName", field: "name" },
      { header: "SKU", comment: "ItemNumber", field: "sku" },
      { header: "Trade", comment: "Trade", field: "trade" },
      { header: "Unit", comment: "Unit", field: "unit" },
      { header: "Tile Width (in)", comment: "TileWidth", field: "tile_width_in" },
      { header: "Tile Length (in)", comment: "TileLength", field: "tile_length_in" },
      { header: "Box Coverage (SF)", comment: "BoxCoverage", field: "box_coverage_sf" },
      { header: "Waste (%)", comment: "WasteAddon", field: "waste_pct" },
      { header: "Color", comment: "Color", field: "color" },
      { header: "Path", comment: "ProductPath", field: "path" },
    ],
    Linear: [
      { header: "Name", comment: "ProductName", field: "name" },
      { header: "SKU", comment: "ItemNumber", field: "sku" },
      { header: "Trade", comment: "Trade", field: "trade" },
      { header: "Unit", comment: "Unit", field: "unit" },
      { header: "Height (ft)", comment: "Height", field: "height_ft" },
      { header: "Waste (%)", comment: "WasteAddon", field: "waste_pct" },
      { header: "Color", comment: "Color", field: "color" },
      { header: "Path", comment: "ProductPath", field: "path" },
    ],
    Count: [
      { header: "Name", comment: "ProductName", field: "name" },
      { header: "SKU", comment: "ItemNumber", field: "sku" },
      { header: "Trade", comment: "Trade", field: "trade" },
      { header: "Unit", comment: "Unit", field: "unit" },
      { header: "Color", comment: "Color", field: "color" },
      { header: "Path", comment: "ProductPath", field: "path" },
    ],
    Area: [
      { header: "Name", comment: "ProductName", field: "name" },
      { header: "SKU", comment: "ItemNumber", field: "sku" },
      { header: "Trade", comment: "Trade", field: "trade" },
      { header: "Unit", comment: "Unit", field: "unit" },
      { header: "Waste (%)", comment: "WasteAddon", field: "waste_pct" },
      { header: "Color", comment: "Color", field: "color" },
      { header: "Path", comment: "ProductPath", field: "path" },
    ],
  },
};

export const MSQ_PRODUCT_SHEET_ORDER: readonly MsqProductSheetName[] = [
  "Roll",
  "Tile",
  "Linear",
  "Count",
  "Area",
];

// ---------------------------------------------------------------------------
// Input & output types

export interface MeasureSquareRollSetup {
  material?: string;
  roll_width_ft?: number;
  width_ft?: number;
  roll_length_ft?: number;
  length_ft?: number;
  repeat_in?: number;
  price_unit?: string;
}

export interface MeasureSquareTileSetup {
  tile_w_in?: number;
  tile_l_in?: number;
  width_in?: number;
  length_in?: number;
  tileW?: number;
  tileL?: number;
  box_sf?: number;
}

export interface MeasureSquareCondition extends DxfCondition {
  measure_role?: "floor_area" | "deduct" | "surface_area" | "linear" | "count" | string;
  color?: string;
  waste_pct?: number;
  height_ft?: number;
  thickness_in?: number;
  rise_ft?: number;
  drop_ft?: number;
  roll_setup?: MeasureSquareRollSetup | null;
  tile_setup?: MeasureSquareTileSetup | null;
  tile_spec?: MeasureSquareTileSetup | null;
  grout?: { tileW?: number; tileL?: number } | null;
  spec?: {
    category?: string;
    trade?: string;
    box_sf?: number;
    unit?: string;
  } | null;
}

export interface MeasureSquareShapeOrigin {
  actor?: string;
  method?: string;
  confidence?: number;
  reviewed?: boolean;
  derived?: boolean;
}

export interface MeasureSquareShape extends DxfShape {
  height_ft?: number;
  height_override?: boolean;
  rise_ft?: number;
  drop_ft?: number;
  computed?: {
    area_sf?: number;
    perimeter_lf?: number;
    count?: number;
  };
  origin?: MeasureSquareShapeOrigin | null;
}

export interface MeasureSquareSheetInput {
  sheet_id: string;
  label?: string;
  dims: { w: number; h: number };
  upp: number;
  scale_confirmed?: boolean;
  scale_source?: string;
  nts?: boolean;
  status?: "draft" | "approved" | string;
}

export interface MeasureSquareProjectInput {
  project_name?: string;
  status?: "draft" | "approved" | string;
  nts_sheets?: readonly string[];
  sheet_levels?: Readonly<Record<string, string>>;
  sheets: readonly MeasureSquareSheetInput[];
  conditions: readonly MeasureSquareCondition[];
  shapes: readonly MeasureSquareShape[];
}

export interface MeasureSquareBundleOptions {
  units?: DxfUnits;
  text_height?: number;
  include_clean_room_layer?: boolean;
  include_scale_bar?: boolean;
}

export interface RoomSummaryRow {
  sheet_id: string;
  sheet_label: string;
  level: string;
  scale_confirmed: boolean;
  scale_warning: string;
  room_id: string;
  room_label: string;
  finish_tag: string;
  finish_name: string;
  finish_status: "confirmed" | "tbd";
  measure_role: string;
  net_area_sf: number;
  gross_area_sf: number;
  hole_area_sf: number;
  perimeter_lf: number;
  base_gross_unadjusted: boolean;
  ai_confidence: number | null;
  reviewed: boolean | null;
}

export interface MeasureSquareSheetManifestEntry {
  sheet_id: string;
  sheet_label: string;
  dxf_file: string;
  scale_confirmed: boolean;
  entities: number;
  shapes: number;
  layers: string[];
  warnings: string[];
}

export interface MeasureSquareExportManifest {
  format: "opentakeoff.measuresquare.bundle.v1";
  project_name: string;
  status: string;
  units: DxfUnits;
  product_template_status: typeof MSQ_PRODUCT_TEMPLATE.status;
  sheets: MeasureSquareSheetManifestEntry[];
  skipped_sheets: { sheet_id: string; sheet_label: string; reason: string }[];
  product_counts: Record<MsqProductSheetName, number>;
  room_count: number;
  tbd_room_count: number;
  base_run_count: number;
  total_confirmed_floor_sf: number;
  total_tbd_floor_sf: number;
  total_base_lf: number;
  warnings: string[];
  files: string[];
}

export interface MeasureSquareBundle {
  zipBytes: Uint8Array;
  manifest: MeasureSquareExportManifest;
  warnings: string[];
  files: string[];
}

// ---------------------------------------------------------------------------
// Helpers

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function posNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function nonNegNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function isFinishTbd(shape: { finishStatus?: string } | null | undefined, cond: MeasureSquareCondition | undefined): boolean {
  if (shape?.finishStatus === "tbd" || cond?.finishStatus === "tbd") return true;
  return String(cond?.finish_tag ?? "").trim().toUpperCase() === "FINISH-TBD";
}

function isSheetNts(sheet: MeasureSquareSheetInput, ntsSet: ReadonlySet<string>): boolean {
  return sheet.nts === true || ntsSet.has(sheet.sheet_id);
}

function effectiveSheetStatus(sheet: MeasureSquareSheetInput, projectStatus?: string): string | undefined {
  return sheet.status ?? projectStatus;
}

function isScaleUnconfirmed(sheet: MeasureSquareSheetInput, projectStatus?: string): boolean {
  return sheet.scale_confirmed === false || effectiveSheetStatus(sheet, projectStatus) === "draft";
}

function escXml(v: unknown): string {
  return String(v)
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(i: number): string {
  let s = "";
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) {
    s = String.fromCharCode(65 + (n % 26)) + s;
  }
  return s;
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+@]|^-(?!\d)/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function resolveTileDims(c: MeasureSquareCondition): { widthIn: number; lengthIn: number; boxSf: number | null } | null {
  const src = c.tile_setup ?? c.tile_spec ?? null;
  const w = posNum(src?.tile_w_in ?? src?.width_in ?? src?.tileW ?? c.grout?.tileW);
  const l = posNum(src?.tile_l_in ?? src?.length_in ?? src?.tileL ?? c.grout?.tileL);
  if (w == null || l == null) return null;
  const boxSf = posNum(src?.box_sf ?? c.spec?.box_sf);
  return { widthIn: w, lengthIn: l, boxSf };
}

function resolveRollDims(c: MeasureSquareCondition): {
  widthFt: number;
  lengthFt: number | null;
  repeatIn: number | null;
  unit: string;
} | null {
  const rs = c.roll_setup;
  if (!rs || typeof rs !== "object" || Array.isArray(rs)) return null;
  const widthFt = posNum(rs.roll_width_ft ?? rs.width_ft);
  if (widthFt == null) return null;
  const lengthFt = posNum(rs.roll_length_ft ?? rs.length_ft);
  const repeatIn = posNum(rs.repeat_in);
  const rawUnit = String(rs.price_unit ?? c.spec?.unit ?? "").trim().toUpperCase();
  const unit = rawUnit === "SY" || rawUnit === "SF" ? rawUnit : rs.material === "carpet" ? "SY" : "SF";
  return { widthFt, lengthFt, repeatIn, unit };
}

function inferConditionRole(c: MeasureSquareCondition, shapes: readonly MeasureSquareShape[]): string {
  if (c.measure_role) return c.measure_role;
  for (const s of shapes) {
    if (s.condition_id === c.id && s.measure_role) return s.measure_role;
  }
  return "floor_area";
}

interface MappedProductRecord {
  sheet: MsqProductSheetName;
  values: Partial<Record<MsqProductField, string | number | null>>;
}

function mapConditionToProduct(
  c: MeasureSquareCondition,
  shapes: readonly MeasureSquareShape[],
): MappedProductRecord {
  const tbd = isFinishTbd(null, c);
  const sku = String(c.finish_tag ?? "").trim() || c.id;
  const rawName = String(c.name ?? "").trim();
  const name = tbd
    ? (rawName || "Finish TBD")
    : (rawName && rawName.toUpperCase() !== sku.toUpperCase() ? `${sku} - ${rawName}` : sku);
  const trade = String(c.spec?.trade ?? c.spec?.category ?? "Flooring").trim() || "Flooring";
  const path = tbd ? "FLOOR360 Takeoff\\TBD" : `FLOOR360 Takeoff\\${trade}`;
  const waste = nonNegNum(c.waste_pct) ?? 0;
  const color = String(c.color ?? "").trim() || "";
  const role = inferConditionRole(c, shapes);

  const roll = !tbd ? resolveRollDims(c) : null;
  if (roll) {
    return {
      sheet: "Roll",
      values: {
        name,
        sku,
        trade,
        unit: roll.unit,
        roll_width_ft: roll.widthFt,
        roll_length_ft: roll.lengthFt,
        pattern_repeat_in: roll.repeatIn,
        waste_pct: waste,
        color,
        path,
      },
    };
  }

  const tile = !tbd ? resolveTileDims(c) : null;
  if (tile) {
    return {
      sheet: "Tile",
      values: {
        name,
        sku,
        trade,
        unit: String(c.spec?.unit ?? "SF").trim().toUpperCase() || "SF",
        tile_width_in: tile.widthIn,
        tile_length_in: tile.lengthIn,
        box_coverage_sf: tile.boxSf,
        waste_pct: waste,
        color,
        path,
      },
    };
  }

  if (role === "linear") {
    return {
      sheet: "Linear",
      values: {
        name,
        sku,
        trade,
        unit: "LF",
        height_ft: posNum(c.height_ft),
        waste_pct: waste,
        color,
        path,
      },
    };
  }

  if (role === "count") {
    return {
      sheet: "Count",
      values: {
        name,
        sku,
        trade,
        unit: "EA",
        color,
        path,
      },
    };
  }

  return {
    sheet: "Area",
    values: {
      name,
      sku,
      trade,
      unit: String(c.spec?.unit ?? "SF").trim().toUpperCase() || "SF",
      waste_pct: waste,
      color,
      path,
    },
  };
}

// ---------------------------------------------------------------------------
// 1. products_measuresquare.xlsx (OOXML + Row-1 header comments via fflate)

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

function buildWorksheetXml(
  rows: readonly (readonly (string | number | null | undefined)[])[],
  legacyDrawingRelId?: string,
): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>',
  ];
  rows.forEach((cells, ri) => {
    out.push(`<row r="${ri + 1}">`);
    cells.forEach((v, ci) => {
      if (v === null || v === undefined || v === "") return;
      const ref = `${colLetter(ci)}${ri + 1}`;
      if (typeof v === "number" && Number.isFinite(v)) {
        out.push(`<c r="${ref}"><v>${v}</v></c>`);
      } else {
        const raw = String(v);
        const sp = /^\s|\s$/.test(raw) ? ' xml:space="preserve"' : "";
        out.push(`<c r="${ref}" t="inlineStr"><is><t${sp}>${escXml(raw)}</t></is></c>`);
      }
    });
    out.push("</row>");
  });
  out.push("</sheetData>");
  if (legacyDrawingRelId) out.push(`<legacyDrawing r:id="${escXml(legacyDrawingRelId)}"/>`);
  out.push("</worksheet>");
  return out.join("");
}

function buildCommentsVml(cols: readonly MsqTemplateColumn[]): string {
  const shapes = cols.map((_, ci) => {
    const id = `_x0000_s${1025 + ci}`;
    return (
      `<v:shape id="${id}" type="#_x0000_t202" style="position:absolute;visibility:hidden" fillcolor="#ffffe1">` +
      `<x:ClientData ObjectType="Note">` +
      `<x:MoveWithCells/><x:SizeWithCells/>` +
      `<x:Anchor>${ci}, 15, 0, 10, ${ci + 2}, 15, 2, 4</x:Anchor>` +
      `<x:Row>0</x:Row><x:Column>${ci}</x:Column>` +
      `</x:ClientData></v:shape>`
    );
  });
  return (
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
    '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe">' +
    '<v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
    shapes.join("") +
    "</xml>"
  );
}

function buildCommentsXml(cols: readonly MsqTemplateColumn[]): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    "<authors><author>FLOOR360 Takeoff</author></authors>",
    "<commentList>",
  ];
  cols.forEach((col, ci) => {
    const ref = `${colLetter(ci)}1`;
    out.push(
      `<comment ref="${ref}" authorId="0"><text><r><t>${escXml(col.comment)}</t></r></text></comment>`,
    );
  });
  out.push("</commentList></comments>");
  return out.join("");
}

export interface ProductXlsxResult {
  xlsxBytes: Uint8Array;
  counts: Record<MsqProductSheetName, number>;
}

/** Build MeasureSquare 8 Product Database .xlsx with Roll, Tile, Linear, Count,
 * and Area tabs plus Row-1 header cell comments from MSQ_PRODUCT_TEMPLATE. */
export function buildMeasureSquareProductXlsx(
  conditions: readonly MeasureSquareCondition[],
  shapes: readonly MeasureSquareShape[] = [],
): ProductXlsxResult {
  const buckets: Record<MsqProductSheetName, MappedProductRecord[]> = {
    Roll: [],
    Tile: [],
    Linear: [],
    Count: [],
    Area: [],
  };

  for (const c of conditions) {
    const mapped = mapConditionToProduct(c, shapes);
    buckets[mapped.sheet].push(mapped);
  }

  const counts: Record<MsqProductSheetName, number> = {
    Roll: buckets.Roll.length,
    Tile: buckets.Tile.length,
    Linear: buckets.Linear.length,
    Count: buckets.Count.length,
    Area: buckets.Area.length,
  };

  const sheetCount = MSQ_PRODUCT_SHEET_ORDER.length;
  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...MSQ_PRODUCT_SHEET_ORDER.map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    ),
    ...MSQ_PRODUCT_SHEET_ORDER.map(
      (_, i) =>
        `<Override PartName="/xl/comments${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>`,
    ),
    "</Types>",
  ].join("");

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const workbook = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>',
    ...MSQ_PRODUCT_SHEET_ORDER.map(
      (name, i) => `<sheet name="${escXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    ),
    "</sheets></workbook>",
  ].join("");

  const wbRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...MSQ_PRODUCT_SHEET_ORDER.map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    "</Relationships>",
  ].join("");

  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rootRels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(wbRels),
    "xl/styles.xml": strToU8(STYLES_XML),
  };

  MSQ_PRODUCT_SHEET_ORDER.forEach((sheetName, i) => {
    const idx = i + 1;
    const cols = MSQ_PRODUCT_TEMPLATE.sheets[sheetName];
    const rows: (string | number | null | undefined)[][] = [
      cols.map((col) => col.header),
      ...buckets[sheetName].map((rec) => cols.map((col) => rec.values[col.field] ?? null)),
    ];
    const sheetRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments${idx}.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/vmlDrawing${idx}.vml"/>` +
      "</Relationships>";

    files[`xl/worksheets/sheet${idx}.xml`] = strToU8(buildWorksheetXml(rows, "rId2"));
    files[`xl/worksheets/_rels/sheet${idx}.xml.rels`] = strToU8(sheetRels);
    files[`xl/comments${idx}.xml`] = strToU8(buildCommentsXml(cols));
    files[`xl/drawings/vmlDrawing${idx}.vml`] = strToU8(buildCommentsVml(cols));
  });

  return { xlsxBytes: zipSync(files, { level: 6 }), counts };
}

// ---------------------------------------------------------------------------
// 2. rooms_summary.csv

export const ROOMS_SUMMARY_HEADERS = [
  "sheet_id",
  "sheet_label",
  "level",
  "scale_confirmed",
  "scale_warning",
  "room_id",
  "room_label",
  "finish_tag",
  "finish_name",
  "finish_status",
  "measure_role",
  "net_area_sf",
  "gross_area_sf",
  "hole_area_sf",
  "perimeter_lf",
  "base_gross_unadjusted",
  "ai_confidence",
  "reviewed",
] as const;

export function computeRoomSummaryRows(project: MeasureSquareProjectInput): RoomSummaryRow[] {
  const ntsSet = new Set(project.nts_sheets ?? []);
  const condById = new Map(project.conditions.map((c) => [c.id, c]));
  const sheetLevels = project.sheet_levels ?? {};
  const rows: RoomSummaryRow[] = [];

  for (const sheet of project.sheets) {
    if (isSheetNts(sheet, ntsSet)) continue;
    if (!(sheet.dims.w > 0) || !(sheet.dims.h > 0) || !(sheet.upp > 0)) continue;

    const sheetLabel = sheet.label || sheet.sheet_id;
    const level = sheetLevels[sheet.sheet_id] ?? "";
    const unconfirmed = isScaleUnconfirmed(sheet, project.status);
    const scaleWarning = unconfirmed ? SCALE_UNCONFIRMED_STAMP : "";

    for (const s of project.shapes) {
      if (s.sheet_id !== sheet.sheet_id) continue;
      if (s.measure_role === "deduct" && s.cuts_shape_id) continue;

      const cond = condById.get(s.condition_id);
      const tbd = isFinishTbd(s, cond);
      const metrics = computeShapeMetrics(s, sheet.dims, sheet.upp, cond);
      const netAreaSf = round2(metrics.area_sf ?? 0);
      const perimeterLf = round2(metrics.perimeter_lf ?? 0);

      let grossAreaSf = netAreaSf;
      let holeAreaSf = 0;
      if ((s.measure_role === "floor_area" || s.measure_role === "deduct") && Array.isArray(s.verts_norm) && s.verts_norm.length >= 3) {
        const outerPx = s.verts_norm.map(([nx, ny]) => [nx * sheet.dims.w, ny * sheet.dims.h]);
        const outerSf = closedMetrics(outerPx).area * sheet.upp * sheet.upp;
        grossAreaSf = round2(outerSf);
        let holesSf = 0;
        for (const ring of s.verts_norm_holes ?? []) {
          if (!Array.isArray(ring) || ring.length < 3) continue;
          const hPx = ring.map(([nx, ny]) => [nx * sheet.dims.w, ny * sheet.dims.h]);
          holesSf += closedMetrics(hPx).area * sheet.upp * sheet.upp;
        }
        holeAreaSf = round2(holesSf);
      }

      const isAiBase =
        s.measure_role === "linear" &&
        (s.origin?.derived === true ||
          s.origin?.method === "derive_base" ||
          s.origin?.actor === "agent");

      const conf = s.origin?.confidence;
      rows.push({
        sheet_id: sheet.sheet_id,
        sheet_label: sheetLabel,
        level,
        scale_confirmed: !unconfirmed,
        scale_warning: scaleWarning,
        room_id: s.id,
        room_label: String(s.label ?? "").trim(),
        finish_tag: String(cond?.finish_tag ?? "").trim() || (tbd ? "FINISH-TBD" : "UNTAGGED"),
        finish_name: String(cond?.name ?? "").trim(),
        finish_status: tbd ? "tbd" : "confirmed",
        measure_role: s.measure_role,
        net_area_sf: netAreaSf,
        gross_area_sf: grossAreaSf,
        hole_area_sf: holeAreaSf,
        perimeter_lf: perimeterLf,
        base_gross_unadjusted: isAiBase,
        ai_confidence: typeof conf === "number" && Number.isFinite(conf) ? round2(conf) : null,
        reviewed: typeof s.origin?.reviewed === "boolean" ? s.origin.reviewed : null,
      });
    }
  }

  return rows;
}

export function formatRoomSummaryCsv(rows: readonly RoomSummaryRow[]): string {
  const lines = [ROOMS_SUMMARY_HEADERS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.sheet_id,
        r.sheet_label,
        r.level,
        r.scale_confirmed,
        r.scale_warning,
        r.room_id,
        r.room_label,
        r.finish_tag,
        r.finish_name,
        r.finish_status,
        r.measure_role,
        r.net_area_sf.toFixed(2),
        r.gross_area_sf.toFixed(2),
        r.hole_area_sf.toFixed(2),
        r.perimeter_lf.toFixed(2),
        r.base_gross_unadjusted,
        r.ai_confidence === null ? "" : r.ai_confidence.toFixed(2),
        r.reviewed === null ? "" : r.reviewed,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

export function buildMeasureSquareRoomsCsv(project: MeasureSquareProjectInput): string {
  return formatRoomSummaryCsv(computeRoomSummaryRows(project));
}

// ---------------------------------------------------------------------------
// 3. README-IMPORT.txt

export function buildMeasureSquareReadme(manifest: MeasureSquareExportManifest): string {
  const lines: string[] = [
    `FLOOR360 Takeoff -> MeasureSquare 8 Export Bundle`,
    `Project: ${manifest.project_name}`,
    `Units: ${manifest.units === "in" ? "Inches ($INSUNITS=1)" : manifest.units === "m" ? "Metres ($INSUNITS=6)" : "Feet ($INSUNITS=2)"}`,
    `Sheets exported: ${manifest.sheets.length}`,
    "",
    "HOW TO IMPORT INTO MEASURESQUARE 8 COMMERCIAL",
    "1. Import each *_msq.dxf plan:",
    "   - Click Import Plan / Import CAD and choose a *_msq.dxf file.",
    "   - In Image Preview, check 'Save CAD file with the project'.",
    "   - Verify scale with the Ruler tool on the 20'-0\" bar on layer OT-SCALE-REF.",
    "   - Toggle layers in the Layers dialog. To run Auto Takeoff cleanly, leave only",
    "     OT-ROOMS-CLEAN and OT-LABELS turned on.",
    "2. Import the product catalog (products_measuresquare.xlsx):",
    "   - Right-click Project Items -> Import/Export -> Import MeasureSquare Excel File.",
    "   - Select products_measuresquare.xlsx.",
    `   - NOTE: Product header/comment mapping is ${manifest.product_template_status}.`,
    "3. Reconcile totals against rooms_summary.csv:",
    "   - Compare room SF, hole cutouts, FINISH-TBD rooms (on OT-FLR-TBD), and base LF.",
    "   - AI-derived base rows are flagged base_gross_unadjusted=true (door openings not deducted).",
  ];

  if (manifest.warnings.length > 0) {
    lines.push("", "WARNINGS");
    for (const w of manifest.warnings) lines.push(`- ${w}`);
  }

  if (manifest.skipped_sheets.length > 0) {
    lines.push("", "SKIPPED SHEETS");
    for (const s of manifest.skipped_sheets) {
      lines.push(`- ${s.sheet_label} (${s.sheet_id}): ${s.reason}`);
    }
  }

  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// 4. Bundle assembler

function uniqueFileName(desired: string, used: Set<string>): string {
  if (!used.has(desired.toLowerCase())) {
    used.add(desired.toLowerCase());
    return desired;
  }
  const dot = desired.lastIndexOf(".");
  const stem = dot > 0 ? desired.slice(0, dot) : desired;
  const ext = dot > 0 ? desired.slice(dot) : "";
  for (let n = 2; ; n++) {
    const candidate = `${stem}_${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
}

export function msqDxfFileName(projectName: string, sheetLabel: string): string {
  const base = dxfFileName(projectName, sheetLabel);
  return base.replace(/\.dxf$/i, "_msq.dxf");
}

export function buildMeasureSquareBundle(
  project: MeasureSquareProjectInput,
  opts: MeasureSquareBundleOptions = {},
): MeasureSquareBundle {
  const projectName = String(project.project_name ?? "").trim() || "takeoff";
  const units: DxfUnits = opts.units === "m" ? "m" : opts.units === "in" ? "in" : "ft";
  const dxfOpts: DxfOptions = {
    profile: "measuresquare",
    units,
    text_height: opts.text_height,
    include_clean_room_layer: opts.include_clean_room_layer,
    include_scale_bar: opts.include_scale_bar,
  };

  const ntsSet = new Set(project.nts_sheets ?? []);
  const zipEntries: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>([
    "products_measuresquare.xlsx",
    "rooms_summary.csv",
    "readme-import.txt",
    "manifest.json",
  ]);
  const sheetEntries: MeasureSquareSheetManifestEntry[] = [];
  const skippedSheets: MeasureSquareExportManifest["skipped_sheets"] = [];
  const warningSet = new Set<string>();

  for (const sheet of project.sheets) {
    const sheetLabel = sheet.label || sheet.sheet_id;
    if (isSheetNts(sheet, ntsSet)) {
      const reason = `Sheet ${sheetLabel} is marked NOT TO SCALE (NTS) — skipped from MeasureSquare DXF export.`;
      skippedSheets.push({ sheet_id: sheet.sheet_id, sheet_label: sheetLabel, reason });
      warningSet.add(reason);
      continue;
    }
    if (!(sheet.dims.w > 0) || !(sheet.dims.h > 0) || !(sheet.upp > 0)) {
      const reason = `Sheet ${sheetLabel} has no valid scale or dimensions — skipped from MeasureSquare DXF export.`;
      skippedSheets.push({ sheet_id: sheet.sheet_id, sheet_label: sheetLabel, reason });
      warningSet.add(reason);
      continue;
    }

    const build = buildSheetDxf(
      {
        sheet_id: sheet.sheet_id,
        label: sheetLabel,
        dims: sheet.dims,
        upp: sheet.upp,
        shapes: project.shapes as DxfShape[],
        conditions: project.conditions as DxfCondition[],
        scale_confirmed: sheet.scale_confirmed,
        scale_source: sheet.scale_source,
        nts: sheet.nts,
        nts_sheets: project.nts_sheets,
        status: sheet.status ?? project.status,
      },
      dxfOpts,
    );

    const fileName = uniqueFileName(msqDxfFileName(projectName, sheetLabel), usedNames);
    zipEntries[fileName] = strToU8(build.dxf);
    for (const w of build.warnings) warningSet.add(w);
    sheetEntries.push({
      sheet_id: sheet.sheet_id,
      sheet_label: sheetLabel,
      dxf_file: fileName,
      scale_confirmed: !isScaleUnconfirmed(sheet, project.status),
      entities: build.entities,
      shapes: build.shapes,
      layers: build.layers,
      warnings: build.warnings,
    });
  }

  const { xlsxBytes, counts: productCounts } = buildMeasureSquareProductXlsx(
    project.conditions,
    project.shapes,
  );
  zipEntries["products_measuresquare.xlsx"] = xlsxBytes;

  const summaryRows = computeRoomSummaryRows(project);
  const roomsCsv = formatRoomSummaryCsv(summaryRows);
  zipEntries["rooms_summary.csv"] = strToU8(roomsCsv);

  let roomCount = 0;
  let tbdRoomCount = 0;
  let baseRunCount = 0;
  let totalConfirmedFloorSf = 0;
  let totalTbdFloorSf = 0;
  let totalBaseLf = 0;
  for (const r of summaryRows) {
    if (r.measure_role === "floor_area") {
      if (r.finish_status === "tbd") {
        tbdRoomCount++;
        totalTbdFloorSf += r.net_area_sf;
      } else {
        roomCount++;
        totalConfirmedFloorSf += r.net_area_sf;
      }
    } else if (r.measure_role === "linear") {
      baseRunCount++;
      totalBaseLf += r.perimeter_lf;
    }
  }

  const warnings = [...warningSet];
  const fileList = [
    ...sheetEntries.map((s) => s.dxf_file),
    "products_measuresquare.xlsx",
    "rooms_summary.csv",
    "README-IMPORT.txt",
    "manifest.json",
  ];

  const manifest: MeasureSquareExportManifest = {
    format: "opentakeoff.measuresquare.bundle.v1",
    project_name: projectName,
    status: String(project.status ?? "approved"),
    units,
    product_template_status: MSQ_PRODUCT_TEMPLATE.status,
    sheets: sheetEntries,
    skipped_sheets: skippedSheets,
    product_counts: productCounts,
    room_count: roomCount,
    tbd_room_count: tbdRoomCount,
    base_run_count: baseRunCount,
    total_confirmed_floor_sf: round2(totalConfirmedFloorSf),
    total_tbd_floor_sf: round2(totalTbdFloorSf),
    total_base_lf: round2(totalBaseLf),
    warnings,
    files: fileList,
  };

  zipEntries["README-IMPORT.txt"] = strToU8(buildMeasureSquareReadme(manifest));
  zipEntries["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2) + "\n");

  const zipBytes = zipSync(zipEntries, { level: 6 });
  return { zipBytes, manifest, warnings, files: fileList };
}

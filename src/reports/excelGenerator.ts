import ExcelJS from 'exceljs';
import type { AnalysisResult, StructuralModel, StudentIdentity } from '../engine/types';
import {
  buildManualConclusion,
  buildManualSegments,
  extractManualEquivalentLoads,
} from '../engine/steps';
import { renderReportDiagramPng, type DiagramKind } from '../utils/diagramExport';
import { analyzeRequestedTasks, mergeTaskAnswers } from '../engine/taskAnalyzer';
import type { ReportOptions } from './docxGenerator';

const CM_TO_INCH = 1 / 2.54;

export interface ExcelDiagramAsset {
  kind: DiagramKind;
  title: string;
  base64: string;
}

function applyA4PrintMargins(ws: ExcelJS.Worksheet) {
  ws.pageSetup = {
    paperSize: 9, // A4 (210mm x 297mm)
    orientation: 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: false,
    verticalCentered: false,
    margins: {
      left: 3 * CM_TO_INCH, // 3 cm left
      right: 2 * CM_TO_INCH, // 2 cm right
      top: 2 * CM_TO_INCH, // 2 cm top
      bottom: 2 * CM_TO_INCH, // 2 cm bottom
      header: 0.8 * CM_TO_INCH,
      footer: 0.8 * CM_TO_INCH,
    },
  };
  ws.views = [{ showGridLines: true }];
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F172A' },
};

const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E293B' },
};

const INPUT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE0F2FE' },
};

const FORMULA_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};

const ACCENT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFECFEFF' },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function styleHeaderCell(cell: ExcelJS.Cell, fontSize = 10) {
  cell.fill = HEADER_FILL;
  cell.font = { name: 'Calibri', size: fontSize, bold: true, color: { argb: 'FFFFFFFF' } };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  cell.border = THIN_BORDER;
}

function styleSubHeaderCell(cell: ExcelJS.Cell) {
  cell.fill = SUBHEADER_FILL;
  cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFE2E8F0' } };
  cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  cell.border = THIN_BORDER;
}

function styleDataCell(
  cell: ExcelJS.Cell,
  opts?: { isInput?: boolean; isFormula?: boolean; numFmt?: string; bold?: boolean; align?: 'left' | 'center' | 'right' }
) {
  cell.font = {
    name: 'Calibri',
    size: 10,
    bold: Boolean(opts?.bold),
    color: { argb: opts?.isInput ? 'FF0369A1' : 'FF0F172A' },
  };
  if (opts?.isInput) {
    cell.fill = INPUT_FILL;
  } else if (opts?.isFormula) {
    cell.fill = FORMULA_FILL;
  }
  if (opts?.numFmt) {
    cell.numFmt = opts.numFmt;
  }
  cell.alignment = {
    vertical: 'middle',
    horizontal: opts?.align || (opts?.numFmt ? 'right' : 'left'),
    wrapText: true,
  };
  cell.border = THIN_BORDER;
}

export async function generateExcelWorkbook(
  identity: StudentIdentity,
  model: StructuralModel,
  result: AnalysisResult,
  diagramAssets: ExcelDiagramAsset[] = []
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SURYASTRUCT AI';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const eqLoads = extractManualEquivalentLoads(model);
  const segments = buildManualSegments(model, result);
  const conclusion = buildManualConclusion(model, result);

  // =========================================================================
  // SHEET 1: Ringkasan & Kesimpulan (Created first, populated with linked refs after coordinates known)
  // =========================================================================
  const wsSummary = wb.addWorksheet('Ringkasan & Kesimpulan');
  const wsData = wb.addWorksheet('Data & Geometri');
  const wsManual = wb.addWorksheet('Perhitungan Manual');
  const wsTable = wb.addWorksheet('Tabel Plot N Q M');
  const wsPlot = wb.addWorksheet('Plot Diagram & Cetak A4');

  [wsSummary, wsData, wsManual, wsTable, wsPlot].forEach(applyA4PrintMargins);

  // =========================================================================
  // POPULATE SHEET 2: Data & Geometri
  // =========================================================================
  wsData.columns = [
    { width: 14 }, // A
    { width: 13 }, // B
    { width: 13 }, // C
    { width: 15 }, // D
    { width: 14 }, // E
    { width: 14 }, // F
    { width: 14 }, // G
    { width: 16 }, // H
    { width: 15 }, // I
    { width: 16 }, // J
    { width: 18 }, // K
  ];

  wsData.mergeCells('A1:K1');
  wsData.getCell('A1').value = 'SURYASTRUCT AI — DATA INPUT, GEOMETRI & KONVERSI BEBAN TERHUBUNG';
  styleHeaderCell(wsData.getCell('A1'), 12);
  wsData.getRow(1).height = 26;

  wsData.mergeCells('A2:K2');
  wsData.getCell('A2').value =
    'Sel berwarna biru muda adalah sel input (Geometri, E, A, I, h, Beban). Sel abu-abu adalah rumus Excel yang otomatis terhubung ke seluruh sheet laporan.';
  wsData.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };

  wsData.getCell('A4').value = 'Judul Model';
  wsData.getCell('B4').value = model.title;
  wsData.mergeCells('B4:E4');
  wsData.getCell('F4').value = 'Jenis Struktur';
  wsData.getCell('G4').value = model.structureType.toUpperCase();
  wsData.getCell('H4').value = 'Klasifikasi';
  wsData.getCell('I4').value = result.determinacy.classification;
  wsData.mergeCells('I4:K4');

  wsData.getCell('A5').value = 'Material';
  wsData.getCell('B5').value = model.materialName;
  wsData.mergeCells('B5:E5');
  wsData.getCell('F5').value = 'Metode Analisis';
  wsData.getCell('G5').value = result.determinacy.methodUsed;
  wsData.mergeCells('G5:K5');

  [4, 5].forEach((r) => {
    for (let c = 1; c <= 11; c++) {
      styleDataCell(wsData.getRow(r).getCell(c), { bold: c === 1 || c === 6 || c === 8 });
    }
  });

  // Table 1: Simpul & Tumpuan (starts Row 8 header, Row 9 data)
  wsData.mergeCells('A7:G7');
  wsData.getCell('A7').value = '1. DATA SIMPUL (NODES), TUMPUAN & REAKSI SOLVER';
  styleSubHeaderCell(wsData.getCell('A7'));

  const nodeHeaders = [
    'Label',
    'Koordinat X (m)',
    'Koordinat Y (m)',
    'Jenis Tumpuan',
    'Rx Solver (kN)',
    'Ry Solver (kN)',
    'Mz Solver (kNm)',
  ];
  nodeHeaders.forEach((h, i) => {
    const cell = wsData.getRow(8).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });
  wsData.getRow(8).height = 24;

  const nodeRowById = new Map<string, number>();
  const nodeStartRow = 9;
  model.nodes.forEach((n, idx) => {
    const r = nodeStartRow + idx;
    nodeRowById.set(n.id, r);
    const reac = result.reactions.find((rc) => rc.nodeId === n.id);
    const row = wsData.getRow(r);
    row.getCell(1).value = n.label;
    row.getCell(2).value = n.x;
    row.getCell(3).value = n.y;
    row.getCell(4).value = n.support;
    row.getCell(5).value = reac ? Number(reac.Rx.toFixed(4)) : 0;
    row.getCell(6).value = reac ? Number(reac.Ry.toFixed(4)) : 0;
    row.getCell(7).value = reac ? Number(reac.Mz.toFixed(4)) : 0;

    styleDataCell(row.getCell(1), { bold: true, align: 'center' });
    styleDataCell(row.getCell(2), { isInput: true, numFmt: '0.00' });
    styleDataCell(row.getCell(3), { isInput: true, numFmt: '0.00' });
    styleDataCell(row.getCell(4), { align: 'center' });
    styleDataCell(row.getCell(5), { numFmt: '0.000' });
    styleDataCell(row.getCell(6), { numFmt: '0.000' });
    styleDataCell(row.getCell(7), { numFmt: '0.000' });
  });

  const nodeEndRow = nodeStartRow + model.nodes.length - 1;
  const nodeTotalRow = nodeEndRow + 1;
  wsData.getRow(nodeTotalRow).getCell(4).value = 'TOTAL REAKSI';
  wsData.getRow(nodeTotalRow).getCell(5).value = {
    formula: `SUM(E${nodeStartRow}:E${nodeEndRow})`,
    result: result.reactions.reduce((s, r) => s + r.Rx, 0),
  };
  wsData.getRow(nodeTotalRow).getCell(6).value = {
    formula: `SUM(F${nodeStartRow}:F${nodeEndRow})`,
    result: result.reactions.reduce((s, r) => s + r.Ry, 0),
  };
  wsData.getRow(nodeTotalRow).getCell(7).value = {
    formula: `SUM(G${nodeStartRow}:G${nodeEndRow})`,
    result: result.reactions.reduce((s, r) => s + r.Mz, 0),
  };
  for (let c = 1; c <= 7; c++) {
    styleDataCell(wsData.getRow(nodeTotalRow).getCell(c), {
      isFormula: c >= 5,
      bold: true,
      numFmt: c >= 5 ? '0.000' : undefined,
    });
  }

  // Table 2: Elemen & Properti Penampang
  const memTitleRow = nodeTotalRow + 2;
  const memHeaderRow = memTitleRow + 1;
  const memStartRow = memHeaderRow + 1;

  wsData.mergeCells(`A${memTitleRow}:J${memTitleRow}`);
  wsData.getCell(`A${memTitleRow}`).value =
    '2. DATA ELEMEN STRUKTUR, PANJANG BENTANG L (RUMUS GEOMETRI) & KEKAKUAN PENAMPANG';
  styleSubHeaderCell(wsData.getCell(`A${memTitleRow}`));

  const memHeaders = [
    'Elemen',
    'Simpul Awal',
    'Simpul Akhir',
    'Panjang L (m)',
    'E (GPa)',
    'Luas A (cm²)',
    'Inersia I (cm⁴)',
    'Tinggi h (mm)',
    'EI (kNm²)',
    'W_el (cm³)',
  ];
  memHeaders.forEach((h, i) => {
    const cell = wsData.getRow(memHeaderRow).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });
  wsData.getRow(memHeaderRow).height = 24;

  model.members.forEach((m, idx) => {
    const r = memStartRow + idx;
    const n1Row = nodeRowById.get(m.startNodeId) || nodeStartRow;
    const n2Row = nodeRowById.get(m.endNodeId) || nodeStartRow;
    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
    const L = n1 && n2 ? Math.hypot(n2.x - n1.x, n2.y - n1.y) : 1;
    const EI = m.E * m.I * 0.01;
    const Wel = m.I / Math.max(0.1, m.h / 20);

    const row = wsData.getRow(r);
    row.getCell(1).value = m.label;
    row.getCell(2).value = n1?.label || '-';
    row.getCell(3).value = n2?.label || '-';
    row.getCell(4).value = {
      formula: `SQRT((B${n2Row}-B${n1Row})^2+(C${n2Row}-C${n1Row})^2)`,
      result: L,
    };
    row.getCell(5).value = m.E;
    row.getCell(6).value = m.A;
    row.getCell(7).value = m.I;
    row.getCell(8).value = m.h;
    row.getCell(9).value = {
      formula: `E${r}*G${r}*0.01`,
      result: EI,
    };
    row.getCell(10).value = {
      formula: `G${r}/(H${r}/20)`,
      result: Wel,
    };

    styleDataCell(row.getCell(1), { bold: true, align: 'center' });
    styleDataCell(row.getCell(2), { align: 'center' });
    styleDataCell(row.getCell(3), { align: 'center' });
    styleDataCell(row.getCell(4), { isFormula: true, numFmt: '0.000' });
    styleDataCell(row.getCell(5), { isInput: true, numFmt: '0.00' });
    styleDataCell(row.getCell(6), { isInput: true, numFmt: '0.00' });
    styleDataCell(row.getCell(7), { isInput: true, numFmt: '0.0' });
    styleDataCell(row.getCell(8), { isInput: true, numFmt: '0.0' });
    styleDataCell(row.getCell(9), { isFormula: true, numFmt: '0.00' });
    styleDataCell(row.getCell(10), { isFormula: true, numFmt: '0.00' });
  });

  const memEndRow = memStartRow + model.members.length - 1;
  const memTotalRow = memEndRow + 1;
  const totalLenVal = model.members.reduce((acc, m) => {
    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
    return acc + (n1 && n2 ? Math.hypot(n2.x - n1.x, n2.y - n1.y) : 0);
  }, 0);

  wsData.getRow(memTotalRow).getCell(3).value = 'Total Bentang';
  wsData.getRow(memTotalRow).getCell(4).value = {
    formula: `SUM(D${memStartRow}:D${memEndRow})`,
    result: totalLenVal,
  };
  for (let c = 1; c <= 10; c++) {
    styleDataCell(wsData.getRow(memTotalRow).getCell(c), {
      isFormula: c === 4,
      bold: true,
      numFmt: c === 4 ? '0.000' : undefined,
    });
  }

  // Table 3: Pembebanan & Resultan Ekivalen
  const loadTitleRow = memTotalRow + 2;
  const loadHeaderRow = loadTitleRow + 1;
  const loadStartRow = loadHeaderRow + 1;

  wsData.mergeCells(`A${loadTitleRow}:K${loadTitleRow}`);
  wsData.getCell(`A${loadTitleRow}`).value =
    '3. DATA PEMBEBANAN & RUMUS RESULTAN BEBAN EKIVALEN TERHUBUNG';
  styleSubHeaderCell(wsData.getCell(`A${loadTitleRow}`));

  const loadHeaders = [
    'Label',
    'Tipe',
    'Elemen/Simpul',
    'Posisi / Awal x (m)',
    'Akhir x (m)',
    'P / q1 / Fx',
    'Sudut(°) / q2 / Fy',
    'Beban Vertikal ↓ Fy (kN)',
    'Beban Horz → Fx (kN)',
    'Titik Tangkap x̄ (m)',
    'Momen CW thd Ref A (kNm)',
  ];
  loadHeaders.forEach((h, i) => {
    const cell = wsData.getRow(loadHeaderRow).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });
  wsData.getRow(loadHeaderRow).height = 28;

  const refX = model.nodes[0]?.x ?? 0;
  let totalDownVal = 0;
  let totalRightVal = 0;
  let totalMomCWVal = 0;

  const loadsList = model.loads.length > 0 ? model.loads : [];
  loadsList.forEach((load, idx) => {
    const r = loadStartRow + idx;
    const eq = eqLoads[idx];
    const row = wsData.getRow(r);

    if (load.type === 'point') {
      const m = model.members.find((mm) => mm.id === load.memberId);
      const n1 = m ? model.nodes.find((n) => n.id === m.startNodeId) : undefined;
      const n2 = m ? model.nodes.find((n) => n.id === m.endNodeId) : undefined;
      const xPos = n1 && n2 ? n1.x + load.positionRatio * (n2.x - n1.x) : 0;
      const rad = (load.angleDeg * Math.PI) / 180;
      const fyDown = load.magnitude * Math.sin(rad);
      const fxRight = load.magnitude * Math.cos(rad);
      const momCW = fyDown * (xPos - refX);
      totalDownVal += fyDown;
      totalRightVal += fxRight;
      totalMomCWVal += momCW;

      row.getCell(1).value = load.label || `P${idx + 1}`;
      row.getCell(2).value = 'point';
      row.getCell(3).value = m?.label || '-';
      row.getCell(4).value = Number(xPos.toFixed(4));
      row.getCell(5).value = Number(xPos.toFixed(4));
      row.getCell(6).value = load.magnitude;
      row.getCell(7).value = load.angleDeg;
      row.getCell(8).value = { formula: `F${r}*SIN(RADIANS(G${r}))`, result: fyDown };
      row.getCell(9).value = { formula: `F${r}*COS(RADIANS(G${r}))`, result: fxRight };
      row.getCell(10).value = { formula: `D${r}`, result: xPos };
      row.getCell(11).value = { formula: `H${r}*(J${r}-$B$${nodeStartRow})`, result: momCW };
    } else if (load.type === 'distributed') {
      const m = model.members.find((mm) => mm.id === load.memberId);
      const n1 = m ? model.nodes.find((n) => n.id === m.startNodeId) : undefined;
      const n2 = m ? model.nodes.find((n) => n.id === m.endNodeId) : undefined;
      const rs = Math.min(load.startRatio, load.endRatio);
      const re = Math.max(load.startRatio, load.endRatio);
      const q1 = load.startRatio <= load.endRatio ? load.startMag : load.endMag;
      const q2 = load.startRatio <= load.endRatio ? load.endMag : load.startMag;
      const x1 = n1 && n2 ? n1.x + rs * (n2.x - n1.x) : 0;
      const x2 = n1 && n2 ? n1.x + re * (n2.x - n1.x) : 0;
      const fyDown = 0.5 * (q1 + q2) * (x2 - x1);
      const xBar = eq?.xBar ?? (x1 + x2) / 2;
      const momCW = fyDown * (xBar - refX);
      totalDownVal += fyDown;
      totalMomCWVal += momCW;

      row.getCell(1).value = load.label || `q${idx + 1}`;
      row.getCell(2).value = 'distributed';
      row.getCell(3).value = m?.label || '-';
      row.getCell(4).value = Number(x1.toFixed(4));
      row.getCell(5).value = Number(x2.toFixed(4));
      row.getCell(6).value = q1;
      row.getCell(7).value = q2;
      row.getCell(8).value = { formula: `0.5*(F${r}+G${r})*(E${r}-D${r})`, result: fyDown };
      row.getCell(9).value = 0;
      row.getCell(10).value = {
        formula: `D${r}+IF((F${r}+G${r})=0,(E${r}-D${r})/2,(E${r}-D${r})*(F${r}+2*G${r})/(3*(F${r}+G${r})))`,
        result: xBar,
      };
      row.getCell(11).value = { formula: `H${r}*(J${r}-$B$${nodeStartRow})`, result: momCW };
    } else if (load.type === 'moment') {
      const m = model.members.find((mm) => mm.id === load.memberId);
      const n1 = m ? model.nodes.find((n) => n.id === m.startNodeId) : undefined;
      const n2 = m ? model.nodes.find((n) => n.id === m.endNodeId) : undefined;
      const xPos = n1 && n2 ? n1.x + load.positionRatio * (n2.x - n1.x) : 0;
      const momCW = -load.magnitude;
      totalMomCWVal += momCW;

      row.getCell(1).value = load.label || `M${idx + 1}`;
      row.getCell(2).value = 'moment';
      row.getCell(3).value = m?.label || '-';
      row.getCell(4).value = Number(xPos.toFixed(4));
      row.getCell(5).value = Number(xPos.toFixed(4));
      row.getCell(6).value = load.magnitude;
      row.getCell(7).value = 0;
      row.getCell(8).value = 0;
      row.getCell(9).value = 0;
      row.getCell(10).value = { formula: `D${r}`, result: xPos };
      row.getCell(11).value = { formula: `-F${r}`, result: momCW };
    } else {
      const n = model.nodes.find((nn) => nn.id === load.nodeId);
      const xPos = n?.x ?? 0;
      const fyDown = -load.fy;
      const fxRight = load.fx;
      const momCW = fyDown * (xPos - refX) - load.mz;
      totalDownVal += fyDown;
      totalRightVal += fxRight;
      totalMomCWVal += momCW;

      row.getCell(1).value = load.label || `N${idx + 1}`;
      row.getCell(2).value = 'nodal';
      row.getCell(3).value = n?.label || '-';
      row.getCell(4).value = Number(xPos.toFixed(4));
      row.getCell(5).value = Number(xPos.toFixed(4));
      row.getCell(6).value = load.fx;
      row.getCell(7).value = load.fy;
      row.getCell(8).value = { formula: `-G${r}`, result: fyDown };
      row.getCell(9).value = { formula: `F${r}`, result: fxRight };
      row.getCell(10).value = { formula: `D${r}`, result: xPos };
      row.getCell(11).value = { formula: `H${r}*(J${r}-$B$${nodeStartRow})`, result: momCW };
    }

    for (let c = 1; c <= 11; c++) {
      styleDataCell(row.getCell(c), {
        isInput: c >= 4 && c <= 7,
        isFormula: c >= 8,
        numFmt: c >= 4 ? '0.00' : undefined,
        align: c <= 3 ? 'center' : 'right',
      });
    }
  });

  if (loadsList.length === 0) {
    const r = loadStartRow;
    wsData.getRow(r).getCell(1).value = '-';
    wsData.getRow(r).getCell(8).value = 0;
    wsData.getRow(r).getCell(9).value = 0;
    wsData.getRow(r).getCell(11).value = 0;
  }

  const loadEndRow = loadStartRow + Math.max(1, loadsList.length) - 1;
  const loadTotalRow = loadEndRow + 1;
  wsData.getRow(loadTotalRow).getCell(7).value = 'TOTAL BEBAN';
  wsData.getRow(loadTotalRow).getCell(8).value = {
    formula: `SUM(H${loadStartRow}:H${loadEndRow})`,
    result: totalDownVal,
  };
  wsData.getRow(loadTotalRow).getCell(9).value = {
    formula: `SUM(I${loadStartRow}:I${loadEndRow})`,
    result: totalRightVal,
  };
  wsData.getRow(loadTotalRow).getCell(11).value = {
    formula: `SUM(K${loadStartRow}:K${loadEndRow})`,
    result: totalMomCWVal,
  };
  for (let c = 1; c <= 11; c++) {
    styleDataCell(wsData.getRow(loadTotalRow).getCell(c), {
      isFormula: c === 8 || c === 9 || c === 11,
      bold: true,
      numFmt: c >= 8 ? '0.000' : undefined,
    });
  }

  // =========================================================================
  // POPULATE SHEET 4: Tabel Plot N Q M
  // =========================================================================
  wsTable.columns = [
    { width: 7 },  // A: No
    { width: 12 }, // B: Elemen
    { width: 12 }, // C: s lokal
    { width: 12 }, // D: x global
    { width: 12 }, // E: y global
    { width: 14 }, // F: N (kN)
    { width: 14 }, // G: Q (kN)
    { width: 14 }, // H: M (kNm)
    { width: 15 }, // I: Defleksi (mm)
    { width: 16 }, // J: Tegangan (MPa)
  ];

  wsTable.mergeCells('A1:J1');
  wsTable.getCell('A1').value = 'TABEL DISKRITISASI PLOT DIAGRAM N, Q, M, DEFORMASI & TEGANGAN';
  styleHeaderCell(wsTable.getCell('A1'), 12);
  wsTable.getRow(1).height = 26;

  wsTable.mergeCells('A2:J2');
  wsTable.getCell('A2').value =
    'Gunakan rentang data ini untuk membuat Chart Excel tambahan atau memantau nilai ekstrem otomatis (=MAX / =MIN).';
  wsTable.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };

  const statLabels = [
    'N_max (kN)',
    'N_min (kN)',
    'Q_max (kN)',
    'Q_min (kN)',
    'M_max(+) (kNm)',
    'M_min(-) (kNm)',
    'δ_max (mm)',
    'σ_max (MPa)',
  ];
  statLabels.forEach((lbl, idx) => {
    const c = idx + 2; // B..I
    const cell = wsTable.getRow(4).getCell(c);
    cell.value = lbl;
    styleSubHeaderCell(cell);
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  });

  const sampleStartRow = 8;
  let sampleIdx = 0;
  const flatSamples: Array<{
    memberIdx: number;
    memberLabel: string;
    s: number;
    x: number;
    y: number;
    N: number;
    Q: number;
    M: number;
    deflMM: number;
    stressMPa: number;
  }> = [];

  for (const md of result.memberDiagrams) {
    const mIndex = Math.max(0, model.members.findIndex((mm) => mm.id === md.memberId));
    for (const s of md.samples) {
      flatSamples.push({
        memberIdx: mIndex,
        memberLabel: md.label,
        s: s.s,
        x: s.x,
        y: s.y,
        N: s.N,
        Q: s.Q,
        M: s.M,
        deflMM: Math.hypot(s.dx, s.dy) * 1000,
        stressMPa: s.stressMPa,
      });
    }
  }

  const sampleEndRow = sampleStartRow + Math.max(1, flatSamples.length) - 1;

  // Linked MAX / MIN summary cells in Row 5 (B5..I5)
  const summaryDefs: Array<{ col: number; formula: string; result: number; fmt: string }> = [
    { col: 2, formula: `MAX(F${sampleStartRow}:F${sampleEndRow})`, result: result.extrema.maxN, fmt: '0.00' },
    { col: 3, formula: `MIN(F${sampleStartRow}:F${sampleEndRow})`, result: result.extrema.minN, fmt: '0.00' },
    { col: 4, formula: `MAX(G${sampleStartRow}:G${sampleEndRow})`, result: result.extrema.maxQ, fmt: '0.00' },
    { col: 5, formula: `MIN(G${sampleStartRow}:G${sampleEndRow})`, result: result.extrema.minQ, fmt: '0.00' },
    { col: 6, formula: `MAX(H${sampleStartRow}:H${sampleEndRow})`, result: result.extrema.maxM, fmt: '0.00' },
    { col: 7, formula: `MIN(H${sampleStartRow}:H${sampleEndRow})`, result: result.extrema.minM, fmt: '0.00' },
    { col: 8, formula: `MAX(I${sampleStartRow}:I${sampleEndRow})`, result: result.extrema.maxDeflectionMM, fmt: '0.000' },
    { col: 9, formula: `MAX(J${sampleStartRow}:J${sampleEndRow})`, result: result.extrema.maxStressMPa, fmt: '0.00' },
  ];
  summaryDefs.forEach((sd) => {
    const cell = wsTable.getRow(5).getCell(sd.col);
    cell.value = { formula: sd.formula, result: sd.result };
    styleDataCell(cell, { isFormula: true, bold: true, numFmt: sd.fmt, align: 'center' });
  });

  const tableHeaders = [
    'No',
    'Elemen',
    's lokal (m)',
    'x (m)',
    'y (m)',
    'Normal N (kN)',
    'Geser Q (kN)',
    'Momen M (kNm)',
    'Defleksi δ (mm)',
    'Tegangan σ (MPa)',
  ];
  tableHeaders.forEach((h, i) => {
    const cell = wsTable.getRow(7).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });
  wsTable.getRow(7).height = 24;

  flatSamples.forEach((pt) => {
    sampleIdx++;
    const r = sampleStartRow + sampleIdx - 1;
    const memSheetRow = memStartRow + pt.memberIdx;
    const row = wsTable.getRow(r);
    row.getCell(1).value = sampleIdx;
    row.getCell(2).value = pt.memberLabel;
    row.getCell(3).value = Number(pt.s.toFixed(4));
    row.getCell(4).value = Number(pt.x.toFixed(4));
    row.getCell(5).value = Number(pt.y.toFixed(4));
    row.getCell(6).value = Number(pt.N.toFixed(4));
    row.getCell(7).value = Number(pt.Q.toFixed(4));
    row.getCell(8).value = Number(pt.M.toFixed(4));
    row.getCell(9).value = Number(pt.deflMM.toFixed(4));
    row.getCell(10).value = {
      formula: `(ABS(F${r})*10/'Data & Geometri'!$F$${memSheetRow})+(ABS(H${r})*('Data & Geometri'!$H$${memSheetRow}/2)*100/'Data & Geometri'!$G$${memSheetRow})`,
      result: Number(pt.stressMPa.toFixed(4)),
    };

    for (let c = 1; c <= 10; c++) {
      styleDataCell(row.getCell(c), {
        isFormula: c === 10,
        numFmt: c === 1 ? '0' : c >= 3 ? (c === 9 ? '0.000' : '0.00') : undefined,
        align: c <= 2 ? 'center' : 'right',
      });
    }
  });

  // =========================================================================
  // POPULATE SHEET 3: Perhitungan Manual
  // =========================================================================
  wsManual.columns = [
    { width: 8 },  // A
    { width: 32 }, // B
    { width: 18 }, // C
    { width: 18 }, // D
    { width: 18 }, // E
    { width: 22 }, // F
    { width: 22 }, // G
  ];

  wsManual.mergeCells('A1:G1');
  wsManual.getCell('A1').value = 'PERHITUNGAN MANUAL LANGKAH DEMI LANGKAH (RUMUS TERHUBUNG OTOMATIS)';
  styleHeaderCell(wsManual.getCell('A1'), 12);
  wsManual.getRow(1).height = 26;

  wsManual.mergeCells('A3:G3');
  wsManual.getCell('A3').value = 'A. KESEIMBANGAN GLOBAL & PERHITUNGAN REAKSI TUMPUAN';
  styleSubHeaderCell(wsManual.getCell('A3'));

  const manualEqHeaders = ['No', 'Besaran / Langkah Keseimbangan', 'Nilai Manual / Rumus', 'Satuan', 'Referensi Solver', 'Selisih Galat', 'Keterangan Rumus'];
  manualEqHeaders.forEach((h, i) => {
    const cell = wsManual.getRow(4).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });

  let curManualRow = 5;
  const addManualCalcRow = (
    no: number | string,
    desc: string,
    valOrFormula: ExcelJS.CellValue,
    unit: string,
    solverVal: ExcelJS.CellValue,
    diffFormula: ExcelJS.CellValue,
    note: string,
    fmt = '0.000'
  ) => {
    const row = wsManual.getRow(curManualRow);
    row.getCell(1).value = no;
    row.getCell(2).value = desc;
    row.getCell(3).value = valOrFormula;
    row.getCell(4).value = unit;
    row.getCell(5).value = solverVal;
    row.getCell(6).value = diffFormula;
    row.getCell(7).value = note;

    styleDataCell(row.getCell(1), { align: 'center', bold: true });
    styleDataCell(row.getCell(2), { bold: false });
    styleDataCell(row.getCell(3), { isFormula: typeof valOrFormula === 'object' && valOrFormula !== null && 'formula' in valOrFormula, bold: true, numFmt: fmt });
    styleDataCell(row.getCell(4), { align: 'center' });
    styleDataCell(row.getCell(5), { numFmt: fmt });
    styleDataCell(row.getCell(6), { isFormula: typeof diffFormula === 'object' && diffFormula !== null && 'formula' in diffFormula, numFmt: '0.0000' });
    styleDataCell(row.getCell(7), {});

    const usedRow = curManualRow;
    curManualRow++;
    return usedRow;
  };

  const spanRow = addManualCalcRow(
    1,
    'Total Panjang Struktur (L_total)',
    { formula: `'Data & Geometri'!D${memTotalRow}`, result: totalLenVal },
    'm',
    totalLenVal,
    { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
    'SUM panjang semua elemen'
  );
  const fyLoadRow = addManualCalcRow(
    2,
    'Total Resultan Beban Vertikal ↓ (ΣFy_beban)',
    { formula: `'Data & Geometri'!H${loadTotalRow}`, result: totalDownVal },
    'kN',
    totalDownVal,
    { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
    'Terhubung ke Sheet Data & Geometri'
  );
  const momLoadRow = addManualCalcRow(
    3,
    'Total Momen Beban thd Titik A CW (ΣM_A,beban)',
    { formula: `'Data & Geometri'!K${loadTotalRow}`, result: totalMomCWVal },
    'kNm',
    totalMomCWVal,
    { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
    'Σ(Fy_ekiv × lengan x̄) searah jarum jam'
  );

  const supportReactions = result.reactions.filter((r) => r.support !== 'none');
  if (supportReactions.length === 2 && result.determinacy.degree === 0) {
    const rPivot = supportReactions[0];
    const rSecond = supportReactions[1];
    const n1Row = nodeRowById.get(rPivot.nodeId) || nodeStartRow;
    const n2Row = nodeRowById.get(rSecond.nodeId) || nodeStartRow + 1;
    const spanAB = rSecond.x - rPivot.x;

    if (Math.abs(spanAB) > 1e-4) {
      const distRow = addManualCalcRow(
        4,
        `Jarak Horizontal Tumpuan ${rPivot.label}-${rSecond.label}`,
        { formula: `'Data & Geometri'!B${n2Row}-'Data & Geometri'!B${n1Row}`, result: spanAB },
        'm',
        spanAB,
        { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
        `X_${rSecond.label} - X_${rPivot.label}`
      );
      const rByRow = addManualCalcRow(
        5,
        `Reaksi Vertikal R_${rSecond.label}y = ΣM_A / L_AB`,
        { formula: `C${momLoadRow}/C${distRow}`, result: rSecond.Ry },
        'kN',
        rSecond.Ry,
        { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
        'Dari ΣM_A = 0'
      );
      addManualCalcRow(
        6,
        `Reaksi Vertikal R_${rPivot.label}y = ΣFy_beban - R_${rSecond.label}y`,
        { formula: `C${fyLoadRow}-C${rByRow}`, result: rPivot.Ry },
        'kN',
        rPivot.Ry,
        { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
        'Dari ΣFy = 0'
      );
      addManualCalcRow(
        7,
        `Reaksi Horizontal R_${rPivot.label}x = -ΣFx_beban`,
        { formula: `-'Data & Geometri'!I${loadTotalRow}`, result: rPivot.Rx },
        'kN',
        rPivot.Rx,
        { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
        'Dari ΣFx = 0'
      );
    }
  } else {
    supportReactions.forEach((rc, idx) => {
      const nRow = nodeRowById.get(rc.nodeId) || nodeStartRow;
      addManualCalcRow(
        4 + idx,
        `Reaksi Tumpuan ${rc.label} (${rc.support}) — Ry`,
        { formula: `'Data & Geometri'!F${nRow}`, result: rc.Ry },
        'kN',
        rc.Ry,
        { formula: `ABS(C${curManualRow}-E${curManualRow})`, result: 0 },
        'Terhubung ke Sheet Data & Geometri'
      );
    });
  }

  const eqFxRow = addManualCalcRow(
    'ΣFx',
    'Verifikasi Keseimbangan Horizontal (ΣRx + ΣFx_beban)',
    {
      formula: `'Data & Geometri'!E${nodeTotalRow}+'Data & Geometri'!I${loadTotalRow}`,
      result: result.equilibriumCheck.sumFx,
    },
    'kN',
    0,
    { formula: `ABS(C${curManualRow})`, result: Math.abs(result.equilibriumCheck.sumFx) },
    'Harus ≈ 0.000',
    '0.0000'
  );
  const eqFyRow = addManualCalcRow(
    'ΣFy',
    'Verifikasi Keseimbangan Vertikal (ΣRy - ΣFy_beban)',
    {
      formula: `'Data & Geometri'!F${nodeTotalRow}-'Data & Geometri'!H${loadTotalRow}`,
      result: result.equilibriumCheck.sumFy,
    },
    'kN',
    0,
    { formula: `ABS(C${curManualRow})`, result: Math.abs(result.equilibriumCheck.sumFy) },
    'Harus ≈ 0.000',
    '0.0000'
  );
  const eqStatusRow = curManualRow;
  wsManual.getRow(eqStatusRow).getCell(1).value = 'OK';
  wsManual.getRow(eqStatusRow).getCell(2).value = 'Status Keseimbangan Statis Global';
  wsManual.getRow(eqStatusRow).getCell(3).value = {
    formula: `IF(AND(ABS(C${eqFxRow})<0.05,ABS(C${eqFyRow})<0.05),"SEIMBANG & VALID","PERIKSA")`,
    result: result.equilibriumCheck.balanced ? 'SEIMBANG & VALID' : 'PERIKSA',
  };
  wsManual.mergeCells(`C${eqStatusRow}:G${eqStatusRow}`);
  for (let c = 1; c <= 7; c++) {
    styleDataCell(wsManual.getRow(eqStatusRow).getCell(c), {
      isFormula: c >= 3,
      bold: true,
      align: c === 1 ? 'center' : 'left',
    });
  }

  // Section B: Piecewise Manual N(x), Q(x), M(x) Segments
  const segTitleRow = eqStatusRow + 2;
  const segHeaderRow = segTitleRow + 1;
  wsManual.mergeCells(`A${segTitleRow}:G${segTitleRow}`);
  wsManual.getCell(`A${segTitleRow}`).value =
    'B. PERSAMAAN & PERHITUNGAN MANUAL GAYA DALAM PER SEGMEN (Q(x), M(x), DAN TITIK Q = 0)';
  styleSubHeaderCell(wsManual.getCell(`A${segTitleRow}`));

  const segHeaders = [
    'Elemen',
    'Interval & Persamaan Q(x), M(x) Manual',
    'x_awal (m)',
    'x_akhir (m)',
    'Δx = x2-x1 (m)',
    'Q_awal → Q_akhir (kN)',
    'M_awal → M_akhir & Titik Kritis (kNm)',
  ];
  segHeaders.forEach((h, i) => {
    const cell = wsManual.getRow(segHeaderRow).getCell(i + 1);
    cell.value = h;
    styleHeaderCell(cell, 9);
  });
  wsManual.getRow(segHeaderRow).height = 26;

  let curSegRow = segHeaderRow + 1;
  segments.forEach((sg) => {
    const r = curSegRow++;
    const row = wsManual.getRow(r);
    row.getCell(1).value = sg.memberLabel;
    row.getCell(2).value = `${sg.intervalLabel}\n${sg.qEquationPlain}\n${sg.mEquationPlain}`;
    row.getCell(3).value = Number(sg.xStart.toFixed(3));
    row.getCell(4).value = Number(sg.xEnd.toFixed(3));
    row.getCell(5).value = {
      formula: `D${r}-C${r}`,
      result: Number((sg.xEnd - sg.xStart).toFixed(3)),
    };
    row.getCell(6).value = `${sg.qStart.toFixed(2)} → ${sg.qEnd.toFixed(2)} kN`;
    row.getCell(7).value =
      sg.xZeroShear !== undefined && sg.mZeroShear !== undefined
        ? `${sg.mStart.toFixed(2)} → ${sg.mEnd.toFixed(2)} | Q=0 di x*=${sg.xZeroShear.toFixed(3)}m ⇒ M=${sg.mZeroShear.toFixed(2)}`
        : `${sg.mStart.toFixed(2)} → ${sg.mEnd.toFixed(2)} kNm`;

    row.height = 42;
    styleDataCell(row.getCell(1), { align: 'center', bold: true });
    styleDataCell(row.getCell(2), {});
    styleDataCell(row.getCell(3), { numFmt: '0.00' });
    styleDataCell(row.getCell(4), { numFmt: '0.00' });
    styleDataCell(row.getCell(5), { isFormula: true, numFmt: '0.00' });
    styleDataCell(row.getCell(6), { align: 'center' });
    styleDataCell(row.getCell(7), { bold: sg.xZeroShear !== undefined });
  });

  // Section C: Kontrol Tegangan & Lendutan Terhubung
  const chkTitleRow = curSegRow + 1;
  const chkHeaderRow = chkTitleRow + 1;
  wsManual.mergeCells(`A${chkTitleRow}:G${chkTitleRow}`);
  wsManual.getCell(`A${chkTitleRow}`).value =
    'C. KONTROL EKSTREM GAYA DALAM, TEGANGAN KOMBINASI & LENDUTAN IZIN (RUMUS TERHUBUNG)';
  styleSubHeaderCell(wsManual.getCell(`A${chkTitleRow}`));

  ['No', 'Parameter Kontrol Teknik', 'Nilai Terhitung (Rumus)', 'Satuan', 'Referensi / Batas', 'Rumus Sumber', 'Status'].forEach(
    (h, i) => {
      const cell = wsManual.getRow(chkHeaderRow).getCell(i + 1);
      cell.value = h;
      styleHeaderCell(cell, 9);
    }
  );

  curManualRow = chkHeaderRow + 1;
  const mAbsRow = curManualRow;
  const maxAbsM = Math.max(Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM));
  const maxAbsQ = Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ));
  const maxAbsN = Math.max(Math.abs(result.extrema.maxN), Math.abs(result.extrema.minN));

  const putCheckRow = (
    no: number,
    label: string,
    formula: string,
    val: number | string,
    unit: string,
    limitVal: number | string,
    srcNote: string,
    statusFormulaOrText: ExcelJS.CellValue,
    fmt = '0.00'
  ) => {
    const r = curManualRow++;
    const row = wsManual.getRow(r);
    row.getCell(1).value = no;
    row.getCell(2).value = label;
    row.getCell(3).value = { formula, result: val };
    row.getCell(4).value = unit;
    row.getCell(5).value = limitVal;
    row.getCell(6).value = srcNote;
    row.getCell(7).value = statusFormulaOrText;

    styleDataCell(row.getCell(1), { align: 'center', bold: true });
    styleDataCell(row.getCell(2), {});
    styleDataCell(row.getCell(3), { isFormula: true, bold: true, numFmt: fmt });
    styleDataCell(row.getCell(4), { align: 'center' });
    styleDataCell(row.getCell(5), { numFmt: typeof limitVal === 'number' ? fmt : undefined, align: typeof limitVal === 'number' ? 'right' : 'center' });
    styleDataCell(row.getCell(6), {});
    styleDataCell(row.getCell(7), {
      isFormula: typeof statusFormulaOrText === 'object' && statusFormulaOrText !== null && 'formula' in statusFormulaOrText,
      bold: true,
      align: 'center',
    });
    return r;
  };

  putCheckRow(
    1,
    'Momen Lentur Absolut Maksimum |M|_max',
    `MAX(ABS('Tabel Plot N Q M'!F5),ABS('Tabel Plot N Q M'!G5))`,
    maxAbsM,
    'kNm',
    '-',
    'Tabel Plot N Q M (MAX/MIN M)',
    'EKSTREM'
  );
  const qAbsRow = putCheckRow(
    2,
    'Gaya Geser Absolut Maksimum |Q|_max',
    `MAX(ABS('Tabel Plot N Q M'!D5),ABS('Tabel Plot N Q M'!E5))`,
    maxAbsQ,
    'kN',
    '-',
    'Tabel Plot N Q M (MAX/MIN Q)',
    'EKSTREM'
  );
  const nAbsRow = putCheckRow(
    3,
    'Gaya Normal Absolut Maksimum |N|_max',
    `MAX(ABS('Tabel Plot N Q M'!B5),ABS('Tabel Plot N Q M'!C5))`,
    maxAbsN,
    'kN',
    '-',
    'Tabel Plot N Q M (MAX/MIN N)',
    'EKSTREM'
  );
  const stressChkRow = putCheckRow(
    4,
    'Tegangan Serat Kombinasi Maksimum σ_max',
    `(C${nAbsRow}*10/'Data & Geometri'!F${memStartRow})+(C${mAbsRow}*('Data & Geometri'!H${memStartRow}/2)*100/'Data & Geometri'!G${memStartRow})`,
    result.extrema.maxStressMPa,
    'MPa',
    240,
    '|N|/A + |M|·(h/2)/I',
    {
      formula: `IF(C${curManualRow}<=240,"AMAN (< 240 MPa)","CEK MUTU BAJA")`,
      result: result.extrema.maxStressMPa <= 240 ? 'AMAN (< 240 MPa)' : 'CEK MUTU BAJA',
    }
  );
  const deflChkRow = putCheckRow(
    5,
    'Lendutan Maksimum Struktur δ_max',
    `'Tabel Plot N Q M'!H5`,
    result.extrema.maxDeflectionMM,
    'mm',
    conclusion.allowableDeflectionMM,
    'Batas layan izin L/360',
    {
      formula: `IF(C${curManualRow}<=E${curManualRow},"AMAN (MEMENUHI L/360)","MELEBIHI L/360")`,
      result: conclusion.deflectionSafe ? 'AMAN (MEMENUHI L/360)' : 'MELEBIHI L/360',
    },
    '0.000'
  );
  const allowChkRow = putCheckRow(
    6,
    'Batas Lendutan Izin L/360',
    `('Data & Geometri'!D${memTotalRow}*1000)/360`,
    conclusion.allowableDeflectionMM,
    'mm',
    '-',
    'Terhubung ke Total Bentang L',
    'STANDAR LAYAN',
    '0.00'
  );
  void qAbsRow;
  void allowChkRow;

  // Section D: 17 Langkah Lengkap Naratif
  const stepsTitleRow = curManualRow + 1;
  wsManual.mergeCells(`A${stepsTitleRow}:G${stepsTitleRow}`);
  wsManual.getCell(`A${stepsTitleRow}`).value = 'D. URAIAN 17 TAHAP PENYELESAIAN AKADEMIK LENGKAP';
  styleSubHeaderCell(wsManual.getCell(`A${stepsTitleRow}`));

  let stepR = stepsTitleRow + 1;
  result.steps.forEach((st) => {
    const row = wsManual.getRow(stepR++);
    row.getCell(1).value = st.number;
    row.getCell(2).value = st.title;
    row.getCell(3).value = `${st.concept}\nHasil: ${st.resultSummary}`;
    wsManual.mergeCells(`C${row.number}:G${row.number}`);
    row.height = 36;
    styleDataCell(row.getCell(1), { align: 'center', bold: true });
    styleDataCell(row.getCell(2), { bold: true });
    styleDataCell(row.getCell(3), {});
  });

  // =========================================================================
  // POPULATE SHEET 1: Ringkasan & Kesimpulan (Linked Dashboard + Kesimpulan Akhir)
  // =========================================================================
  wsSummary.columns = [
    { width: 8 },  // A
    { width: 34 }, // B
    { width: 22 }, // C
    { width: 14 }, // D
    { width: 36 }, // E
  ];

  wsSummary.mergeCells('A1:E1');
  wsSummary.getCell('A1').value = 'SURYASTRUCT AI — LAPORAN ANALISIS STRUKTUR & KESIMPULAN AKHIR';
  styleHeaderCell(wsSummary.getCell('A1'), 13);
  wsSummary.getRow(1).height = 28;

  wsSummary.mergeCells('A2:E2');
  wsSummary.getCell('A2').value =
    'Format Cetak A4 Resmi (Margin Kiri 3 cm, Atas/Kanan/Bawah 2 cm) — Seluruh Angka Terhubung via Rumus Antar-Sheet.';
  wsSummary.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };

  const identityRows: Array<[string, string]> = [
    ['Nama Mahasiswa', identity.studentName || '-'],
    ['NIM / NRP', identity.nim || '-'],
    ['Judul Tugas / Model', identity.assignmentTitle || model.title],
    ['Mata Kuliah', identity.course || model.course],
    ['Dosen Pengampu', identity.lecturer || '-'],
    ['Program Studi / Universitas', `${identity.department || 'Teknik Sipil'} · ${identity.university || '-'}`],
    ['Tahun Akademik / Tanggal', `${identity.academicYear || '2026/2027'} · ${identity.submissionDate || '-'}`],
  ];
  let sumRow = 4;
  identityRows.forEach(([k, v]) => {
    const r = wsSummary.getRow(sumRow++);
    r.getCell(1).value = '•';
    r.getCell(2).value = k;
    r.getCell(3).value = v;
    wsSummary.mergeCells(`C${r.number}:E${r.number}`);
    styleDataCell(r.getCell(1), { align: 'center' });
    styleDataCell(r.getCell(2), { bold: true });
    styleDataCell(r.getCell(3), {});
  });

  sumRow++;
  wsSummary.mergeCells(`A${sumRow}:E${sumRow}`);
  wsSummary.getCell(`A${sumRow}`).value = 'REKAPITULASI HASIL UTAMA (TERHUBUNG KE PERHITUNGAN MANUAL & TABEL PLOT)';
  styleSubHeaderCell(wsSummary.getCell(`A${sumRow}`));
  sumRow++;

  ['No', 'Parameter Hasil Analisis', 'Nilai (Rumus Link)', 'Satuan', 'Keterangan / Sumber'].forEach((h, i) => {
    styleHeaderCell(wsSummary.getRow(sumRow).getCell(i + 1), 9);
    wsSummary.getRow(sumRow).getCell(i + 1).value = h;
  });
  sumRow++;

  const summaryLinks: Array<[number, string, string, number | string, string, string, string]> = [
    [1, 'Total Panjang Struktur', `'Perhitungan Manual'!C${spanRow}`, totalLenVal, 'm', 'Link: Perhitungan Manual', '0.00'],
    [2, 'Total Beban Vertikal Bekerja', `'Perhitungan Manual'!C${fyLoadRow}`, totalDownVal, 'kN', 'Link: Data & Geometri', '0.00'],
    [3, 'Status Keseimbangan Statis', `'Perhitungan Manual'!C${eqStatusRow}`, result.equilibriumCheck.balanced ? 'SEIMBANG & VALID' : 'PERIKSA', '-', 'Cek ΣFx=0, ΣFy=0, ΣM=0', '@'],
    [4, 'Momen Lentur Positif Maksimum M(+)', `'Tabel Plot N Q M'!F5`, result.extrema.maxM, 'kNm', conclusion.maxPositiveMoment.location, '0.00'],
    [5, 'Momen Lentur Negatif Maksimum M(-)', `'Tabel Plot N Q M'!G5`, result.extrema.minM, 'kNm', conclusion.maxNegativeMoment.location, '0.00'],
    [6, 'Gaya Geser Absolut Maksimum |Q|_max', `'Perhitungan Manual'!C${qAbsRow}`, maxAbsQ, 'kN', conclusion.maxAbsShear.location, '0.00'],
    [7, 'Gaya Normal Absolut Maksimum |N|_max', `'Perhitungan Manual'!C${nAbsRow}`, maxAbsN, 'kN', conclusion.maxAbsAxial.location, '0.00'],
    [8, 'Lendutan Maksimum Struktur δ_max', `'Perhitungan Manual'!C${deflChkRow}`, result.extrema.maxDeflectionMM, 'mm', 'Link: Tabel Plot N Q M', '0.000'],
    [9, 'Tegangan Kombinasi Maksimum σ_max', `'Perhitungan Manual'!C${stressChkRow}`, result.extrema.maxStressMPa, 'MPa', 'Link: Perhitungan Manual', '0.00'],
    [10, 'Status Kelayakan Layan (L/360)', `'Perhitungan Manual'!G${deflChkRow}`, conclusion.deflectionSafe ? 'AMAN (MEMENUHI L/360)' : 'MELEBIHI L/360', '-', 'Perbandingan δ_max vs L/360', '@'],
  ];

  summaryLinks.forEach(([no, label, formula, val, unit, note, fmt]) => {
    const r = wsSummary.getRow(sumRow++);
    r.getCell(1).value = no;
    r.getCell(2).value = label;
    r.getCell(3).value = { formula, result: val };
    r.getCell(4).value = unit;
    r.getCell(5).value = note;
    styleDataCell(r.getCell(1), { align: 'center', bold: true });
    styleDataCell(r.getCell(2), {});
    styleDataCell(r.getCell(3), {
      isFormula: true,
      bold: true,
      numFmt: fmt === '@' ? undefined : fmt,
      align: fmt === '@' ? 'center' : 'right',
    });
    styleDataCell(r.getCell(4), { align: 'center' });
    styleDataCell(r.getCell(5), {});
  });

  sumRow++;
  wsSummary.mergeCells(`A${sumRow}:E${sumRow}`);
  wsSummary.getCell(`A${sumRow}`).value = 'KESIMPULAN AKHIR ANALISIS STRUKTUR';
  styleHeaderCell(wsSummary.getCell(`A${sumRow}`), 11);
  sumRow++;

  conclusion.bulletPoints.forEach((bp, idx) => {
    const r = wsSummary.getRow(sumRow++);
    r.getCell(1).value = idx + 1;
    r.getCell(2).value = bp;
    wsSummary.mergeCells(`B${r.number}:E${r.number}`);
    r.height = 34;
    styleDataCell(r.getCell(1), { align: 'center', bold: true });
    styleDataCell(r.getCell(2), {});
    r.getCell(2).fill = ACCENT_FILL;
  });

  // =========================================================================
  // POPULATE SHEET 5: Plot Diagram & Cetak A4 (Embedded PNG Diagrams + Conclusion)
  // =========================================================================
  wsPlot.columns = [
    { width: 22 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
  ];

  wsPlot.mergeCells('A1:D1');
  wsPlot.getCell('A1').value = `PLOT DIAGRAM MEKANIKA & FEM — ${(identity.assignmentTitle || model.title).toUpperCase()}`;
  styleHeaderCell(wsPlot.getCell('A1'), 12);
  wsPlot.getRow(1).height = 26;

  wsPlot.mergeCells('A2:D2');
  wsPlot.getCell('A2').value = `Disusun oleh: ${identity.studentName || '-'} (${identity.nim || '-'}) · Mata Kuliah: ${identity.course || model.course} · Kertas A4 (Margin Kiri 3 cm, Atas/Kanan/Bawah 2 cm)`;
  wsPlot.getCell('A2').font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF334155' } };

  let plotRow = 4;
  if (diagramAssets.length > 0) {
    for (const asset of diagramAssets) {
      wsPlot.mergeCells(`A${plotRow}:D${plotRow}`);
      wsPlot.getCell(`A${plotRow}`).value = asset.title;
      styleSubHeaderCell(wsPlot.getCell(`A${plotRow}`));
      plotRow++;

      const cleanBase64 = asset.base64.includes(',') ? asset.base64.split(',')[1] : asset.base64;
      const imgId = wb.addImage({
        base64: cleanBase64,
        extension: 'png',
      });

      const imgStartRowZeroBased = plotRow - 1;
      wsPlot.addImage(imgId, {
        tl: { col: 0, row: imgStartRowZeroBased },
        ext: { width: 590, height: 236 },
      });

      // Reserve height across 13 Excel rows (~236 px)
      for (let k = 0; k < 13; k++) {
        wsPlot.getRow(plotRow + k).height = 18;
      }
      plotRow += 13;

      // Add live extreme metric reference bar right under each plot
      wsPlot.getRow(plotRow).getCell(1).value = 'Ringkasan Nilai Ekstrem (Terhubung):';
      wsPlot.mergeCells(`A${plotRow}:B${plotRow}`);
      styleDataCell(wsPlot.getRow(plotRow).getCell(1), { bold: true });
      if (asset.kind === 'FBD') {
        wsPlot.getRow(plotRow).getCell(3).value = 'Keseimbangan:';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${eqStatusRow}`,
          result: result.equilibriumCheck.balanced ? 'SEIMBANG & VALID' : 'PERIKSA',
        };
      } else if (asset.kind === 'N') {
        wsPlot.getRow(plotRow).getCell(3).value = 'N_max / N_min (kN):';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${nAbsRow}`,
          result: maxAbsN,
        };
      } else if (asset.kind === 'Q') {
        wsPlot.getRow(plotRow).getCell(3).value = '|Q|_max (kN):';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${qAbsRow}`,
          result: maxAbsQ,
        };
      } else if (asset.kind === 'M') {
        wsPlot.getRow(plotRow).getCell(3).value = '|M|_max (kNm):';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${mAbsRow}`,
          result: maxAbsM,
        };
      } else if (asset.kind === 'DEFORM') {
        wsPlot.getRow(plotRow).getCell(3).value = 'δ_max (mm):';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${deflChkRow}`,
          result: result.extrema.maxDeflectionMM,
        };
      } else {
        wsPlot.getRow(plotRow).getCell(3).value = 'σ_max (MPa):';
        wsPlot.getRow(plotRow).getCell(4).value = {
          formula: `'Perhitungan Manual'!C${stressChkRow}`,
          result: result.extrema.maxStressMPa,
        };
      }
      styleDataCell(wsPlot.getRow(plotRow).getCell(3), { align: 'right' });
      styleDataCell(wsPlot.getRow(plotRow).getCell(4), {
        isFormula: true,
        bold: true,
        numFmt: asset.kind === 'FBD' ? undefined : asset.kind === 'DEFORM' ? '0.000' : '0.00',
      });
      plotRow += 2;
    }
  } else {
    wsPlot.mergeCells(`A${plotRow}:D${plotRow}`);
    wsPlot.getCell(`A${plotRow}`).value =
      'Tabel koordinat grafik tersedia di sheet "Tabel Plot N Q M" untuk plotting langsung.';
    styleDataCell(wsPlot.getCell(`A${plotRow}`), {});
    plotRow += 2;
  }

  // Final Conclusion Box at bottom of Plot & Print Sheet
  wsPlot.mergeCells(`A${plotRow}:D${plotRow}`);
  wsPlot.getCell(`A${plotRow}`).value = 'KESIMPULAN AKHIR HASIL PERHITUNGAN & PLOT DIAGRAM';
  styleHeaderCell(wsPlot.getCell(`A${plotRow}`), 11);
  plotRow++;

  conclusion.bulletPoints.forEach((bp, i) => {
    wsPlot.mergeCells(`A${plotRow}:D${plotRow}`);
    const cell = wsPlot.getCell(`A${plotRow}`);
    cell.value = `${i + 1}. ${bp}`;
    wsPlot.getRow(plotRow).height = 30;
    styleDataCell(cell, {});
    cell.fill = ACCENT_FILL;
    plotRow++;
  });

  // Dedicated Worksheet: Jawaban Pertanyaan Soal
  const taskAnswers = mergeTaskAnswers(
    analyzeRequestedTasks(model, result),
    model.taskAnswers
  );
  if (taskAnswers.length > 0) {
    const wsAns = wb.addWorksheet('Jawaban Pertanyaan Soal');
    applyA4PrintMargins(wsAns);
    wsAns.columns = [
      { width: 8 },
      { width: 42 },
      { width: 40 },
      { width: 52 },
    ];
    wsAns.mergeCells('A1:D1');
    wsAns.getCell('A1').value = 'JAWABAN LENGKAP SETIAP PERTANYAAN SOAL (TERVERIFIKASI SOLVER)';
    styleHeaderCell(wsAns.getCell('A1'), 12);
    wsAns.getRow(1).height = 26;

    ['No', 'Pertanyaan Soal', 'Ringkasan Jawaban', 'Langkah Penyelesaian & Asumsi'].forEach((h, i) => {
      const c = wsAns.getRow(3).getCell(i + 1);
      c.value = h;
      styleHeaderCell(c, 9);
    });
    wsAns.getRow(3).height = 22;

    taskAnswers.forEach((ans, idx) => {
      const r = wsAns.getRow(4 + idx);
      r.getCell(1).value = ans.weightPercent ? `${ans.number} (${ans.weightPercent}%)` : ans.number;
      r.getCell(2).value = ans.question;
      r.getCell(3).value = ans.summaryAnswer;
      r.getCell(4).value = [
        ...ans.calculationSteps.map((s, si) => `${si + 1}. ${s}`),
        ...(ans.assumptions.length > 0 ? [`Asumsi: ${ans.assumptions.join('; ')}`] : []),
      ].join('\n');
      r.height = Math.max(48, Math.min(180, (ans.calculationSteps.length + 2) * 18));
      styleDataCell(r.getCell(1), { bold: true, align: 'center' });
      styleDataCell(r.getCell(2), { bold: true });
      styleDataCell(r.getCell(3), {});
      styleDataCell(r.getCell(4), {});
    });
  }

  return wb;
}

export async function generateExcelReportBlob(
  identity: StudentIdentity,
  model: StructuralModel,
  result: AnalysisResult,
  options?: Partial<ReportOptions>
): Promise<Blob> {
  const opts: ReportOptions = {
    includeFbd: options?.includeFbd ?? true,
    includeNormal: options?.includeNormal ?? true,
    includeShear: options?.includeShear ?? true,
    includeMoment: options?.includeMoment ?? true,
    includeDeform: options?.includeDeform ?? true,
    includeFemMesh: options?.includeFemMesh ?? false,
    includeStress: options?.includeStress ?? true,
    includeBab1: true,
    includeBab2: true,
    includeBab3: true,
    includeBab4: true,
    includeBab5: true,
    landscapeWideDiagrams: false,
  };

  const diagramSpecs: Array<{ en: boolean; kind: DiagramKind; title: string }> = [
    { en: opts.includeFbd, kind: 'FBD', title: '1. Free Body Diagram (FBD) & Reaksi Tumpuan' },
    { en: opts.includeNormal, kind: 'N', title: '2. Diagram Gaya Normal N(x)' },
    { en: opts.includeShear, kind: 'Q', title: '3. Diagram Gaya Geser Q(x)' },
    { en: opts.includeMoment, kind: 'M', title: '4. Diagram Momen Lentur M(x)' },
    { en: opts.includeDeform, kind: 'DEFORM', title: '5. Diagram Deformasi / Lendutan Struktur' },
    { en: opts.includeFemMesh, kind: 'MESH', title: '6. Diskritisasi Mesh Elemen Hingga (FEM)' },
    { en: opts.includeStress, kind: 'STRESS', title: '7. Kontur Tegangan Maksimum (MPa)' },
  ];

  const assets: ExcelDiagramAsset[] = [];
  for (const spec of diagramSpecs) {
    if (!spec.en) continue;
    const png = await renderReportDiagramPng(model, result, spec.kind, 1400, 560);
    if (png) {
      assets.push({ kind: spec.kind, title: spec.title, base64: png });
    }
  }

  const wb = await generateExcelWorkbook(identity, model, result, assets);
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

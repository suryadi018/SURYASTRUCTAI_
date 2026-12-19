import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ISectionOptions,
} from 'docx';
import { jsPDF } from 'jspdf';
import type { AnalysisResult, StructuralModel, StudentIdentity } from '../engine/types';
import { buildManualConclusion, buildManualSegments } from '../engine/steps';
import { computeIndeterminateMethods } from '../engine/indeterminateMethods';
import {
  analyzeRequestedTasks,
  evaluateProblemLoadCombination,
  mergeTaskAnswers,
} from '../engine/taskAnalyzer';
import { renderReportDiagramPng, type DiagramKind } from '../utils/diagramExport';

export interface ReportOptions {
  includeFbd: boolean;
  includeNormal: boolean;
  includeShear: boolean;
  includeMoment: boolean;
  includeDeform: boolean;
  includeFemMesh: boolean;
  includeStress: boolean;
  includeBab1: boolean;
  includeBab2: boolean;
  includeBab3: boolean;
  includeBab4: boolean;
  includeBab5: boolean;
  landscapeWideDiagrams: boolean;
}

export interface QualityCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export function validateReportQuality(
  identity: StudentIdentity,
  model: StructuralModel,
  result: AnalysisResult,
  options: ReportOptions
): QualityCheckItem[] {
  const anyDiagram =
    options.includeFbd ||
    options.includeNormal ||
    options.includeShear ||
    options.includeMoment ||
    options.includeDeform ||
    options.includeFemMesh ||
    options.includeStress;

  return [
    {
      id: 'identity',
      label: 'Kelengkapan Identitas Mahasiswa',
      passed: Boolean(identity.studentName.trim() && identity.nim.trim() && identity.assignmentTitle.trim()),
      detail:
        identity.studentName.trim() && identity.nim.trim()
          ? `${identity.studentName} (${identity.nim})`
          : 'Lengkapi Nama Mahasiswa, NIM, dan Judul Tugas.',
    },
    {
      id: 'solver',
      label: 'Validasi Keseimbangan & Hasil Solver',
      passed: result.valid && result.equilibriumCheck.balanced,
      detail: result.valid
        ? `ΣFx=${result.equilibriumCheck.sumFx.toFixed(4)}, ΣFy=${result.equilibriumCheck.sumFy.toFixed(4)}, ΣM=${result.equilibriumCheck.sumM.toFixed(4)}`
        : result.error || 'Solver belum valid.',
    },
    {
      id: 'units',
      label: 'Konsistensi Satuan SI',
      passed: Boolean(model.units.force && model.units.length),
      detail: `Satuan gaya: ${model.units.force}, panjang: ${model.units.length}, tegangan: MPa.`,
    },
    {
      id: 'diagrams',
      label: 'Penyertaan Diagram Struktur',
      passed: anyDiagram,
      detail: anyDiagram
        ? 'Diagram FBD, N, Q, M & Deformasi siap disisipkan resolusi tinggi.'
        : 'Pilih minimal satu diagram untuk disertakan.',
    },
    {
      id: 'margins',
      label: 'Margin A4 & Proporsi Tabel/Gambar',
      passed: true,
      detail: 'A4 (Kiri 4 cm, Kanan/Atas/Bawah 3 cm), gambar proporsional di dalam area cetak.',
    },
    {
      id: 'headings',
      label: 'Struktur Heading & Penomoran Halaman',
      passed: true,
      detail: 'Times New Roman 12 pt, spasi 1.5, rata kiri-kanan (Justify), nomor halaman otomatis.',
    },
  ];
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function detectDocxImageType(dataUrl: string): 'png' | 'jpg' | 'gif' | 'bmp' {
  const match = /^data:image\/([a-zA-Z0-9+.\-]+);/i.exec(dataUrl);
  const subtype = (match?.[1] || 'png').toLowerCase();
  if (subtype === 'jpeg' || subtype === 'jpg') return 'jpg';
  if (subtype === 'gif') return 'gif';
  if (subtype === 'bmp') return 'bmp';
  return 'png';
}

export function latexToReadableWordMath(raw: string): string {
  let out = raw;
  // Iteratively simplify nested \frac{a}{b} -> (a) / (b)
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1) / ($2)');
    if (next === out) break;
    out = next;
  }
  return out
    .replace(/\\left\(/g, '(')
    .replace(/\\right\)/g, ')')
    .replace(/\\left\[/g, '[')
    .replace(/\\right\]/g, ']')
    .replace(/\\left\\\{/g, '{')
    .replace(/\\right\\\}/g, '}')
    .replace(/\\text\{([^{}]+)\}/g, '$1')
    .replace(/\\vec\{([^{}]+)\}/g, '$1⃗')
    .replace(/\\quad/g, '   ')
    .replace(/\\qquad/g, '     ')
    .replace(/\\,|\\;|\\!/g, ' ')
    .replace(/\\implies|\\Rightarrow/g, '⇒')
    .replace(/\\approx/g, '≈')
    .replace(/\\leq/g, '≤')
    .replace(/\\geq/g, '≥')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\pm/g, '±')
    .replace(/\\sum/g, '∑')
    .replace(/\\int/g, '∫')
    .replace(/\\det/g, 'det')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\varepsilon|\\epsilon/g, 'ε')
    .replace(/\\kappa/g, 'κ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\psi/g, 'ψ')
    .replace(/\\perp/g, '⊥')
    .replace(/\\parallel/g, '∥')
    .replace(/\\max/g, 'maks')
    .replace(/\\min/g, 'min')
    .replace(/\^\\circ/g, '°')
    .replace(/\^2/g, '²')
    .replace(/\^3/g, '³')
    .replace(/\\&/g, '&')
    .replace(/\\_/g, '_')
    .replace(/_\{([^{}]+)\}/g, '_$1')
    .replace(/\\\\/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function bodyParagraph(text: string, bold = false, spacingAfter = 120): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 360, after: spacingAfter },
    children: [
      new TextRun({
        text,
        font: 'Times New Roman',
        size: 24, // 12pt
        color: '000000',
        bold,
      }),
    ],
  });
}

function headingParagraph(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_1): Paragraph {
  return new Paragraph({
    heading: level,
    alignment: level === HeadingLevel.HEADING_1 ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { line: 360, before: 240, after: 140 },
    children: [
      new TextRun({
        text,
        font: 'Times New Roman',
        size: level === HeadingLevel.HEADING_1 ? 28 : 24,
        bold: true,
        color: '000000',
      }),
    ],
  });
}

function makeCell(text: string, bold = false, align: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.LEFT): TableCell {
  return new TableCell({
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
      bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
      left: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
      right: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
    },
    children: [
      new Paragraph({
        alignment: align,
        spacing: { line: 276, after: 0 },
        children: [
          new TextRun({
            text,
            font: 'Times New Roman',
            size: 22, // 11pt table
            bold,
            color: '000000',
          }),
        ],
      }),
    ],
  });
}

// 1 cm = 566.93 twips -> 4cm = 2268, 3cm = 1701
const MARGIN_LEFT = 2268;
const MARGIN_STD = 1701;
const A4_W = 11906;
const A4_H = 16838;

export async function generateWordReportBlob(
  identity: StudentIdentity,
  model: StructuralModel,
  result: AnalysisResult,
  options: ReportOptions
): Promise<Blob> {
  // Pre-render all requested high-resolution PNG diagrams
  const diagramItems: Array<{ kind: DiagramKind; caption: string; dataUrl: string }> = [];
  let figNum = 1;
  const pushDiagram = async (enabled: boolean, kind: DiagramKind, captionTitle: string) => {
    if (!enabled) return;
    const dataUrl = await renderReportDiagramPng(model, result, kind, 1400, 560);
    if (dataUrl) {
      diagramItems.push({
        kind,
        caption: `Gambar ${figNum++}. ${captionTitle}`,
        dataUrl,
      });
    }
  };

  const resolvedTaskAnswers = mergeTaskAnswers(
    analyzeRequestedTasks(model, result),
    model.taskAnswers
  );
  const comboInfo = evaluateProblemLoadCombination(model);

  const diagramQuestionRefs = (kind: DiagramKind): string => {
    const matched = resolvedTaskAnswers
      .filter((a) => a.recommendedDiagramMode === kind || (kind === 'Q' && a.category === 'diagram'))
      .map((a) => `No. ${a.number}`);
    return matched.length > 0 ? ` (Menjawab Soal ${matched.join(', ')})` : '';
  };

  await pushDiagram(options.includeFbd, 'FBD', `Free Body Diagram (FBD) dan Reaksi Tumpuan Struktur.${diagramQuestionRefs('FBD')}`);
  await pushDiagram(options.includeNormal, 'N', `Diagram Gaya Normal (N).${diagramQuestionRefs('N')}`);
  await pushDiagram(options.includeShear, 'Q', `Diagram Gaya Geser (Q).${diagramQuestionRefs('Q')}`);
  await pushDiagram(options.includeMoment, 'M', `Diagram Momen Lentur (M).${diagramQuestionRefs('M')}`);
  await pushDiagram(options.includeDeform, 'DEFORM', `Visualisasi Deformasi / Lendutan Struktur.${diagramQuestionRefs('DEFORM')}`);
  await pushDiagram(options.includeFemMesh, 'MESH', 'Diskritisasi Mesh Elemen Hingga (Node & Elemen).');
  await pushDiagram(options.includeStress, 'STRESS', 'Kontur Tegangan Gabungan Elemen Hingga (MPa).');

  // Cover Page Children
  const coverChildren: Array<Paragraph | Table> = [];
  if (identity.universityLogoDataUrl) {
    try {
      const logoBytes = dataUrlToUint8Array(identity.universityLogoDataUrl);
      coverChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 240 },
          children: [
            new ImageRun({
              data: logoBytes,
              transformation: { width: 110, height: 110 },
              type: detectDocxImageType(identity.universityLogoDataUrl),
            }),
          ],
        })
      );
    } catch {
      // Ignore malformed optional logo
    }
  }

  const coverLines = [
    { text: (identity.university || 'UNIVERSITAS TEKNIK').toUpperCase(), size: 28, bold: true, after: 80 },
    { text: (identity.faculty || 'FAKULTAS TEKNIK').toUpperCase(), size: 26, bold: true, after: 80 },
    { text: (identity.department || 'PROGRAM STUDI TEKNIK SIPIL').toUpperCase(), size: 26, bold: true, after: 480 },
    { text: 'LAPORAN TUGAS ANALISIS STRUKTUR', size: 30, bold: true, after: 180 },
    { text: (identity.assignmentTitle || model.title).toUpperCase(), size: 28, bold: true, after: 160 },
    { text: `Mata Kuliah: ${identity.course || model.course}`, size: 24, bold: false, after: 640 },
    { text: 'Disusun oleh:', size: 24, bold: false, after: 120 },
    { text: `Nama: ${identity.studentName || '-'}`, size: 24, bold: true, after: 80 },
    { text: `NIM: ${identity.nim || '-'}`, size: 24, bold: true, after: 420 },
    ...(identity.lecturer
      ? [{ text: `Dosen Pengampu: ${identity.lecturer}`, size: 24, bold: false, after: 360 }]
      : []),
    {
      text: `${identity.academicYear || 'Tahun Akademik 2026/2027'}${identity.submissionDate ? ` · ${identity.submissionDate}` : ''}`,
      size: 24,
      bold: true,
      after: 120,
    },
  ];

  for (const line of coverLines) {
    coverChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { line: 360, after: line.after },
        children: [
          new TextRun({
            text: line.text,
            font: 'Times New Roman',
            size: line.size,
            bold: line.bold,
            color: '000000',
          }),
        ],
      })
    );
  }
  coverChildren.push(new Paragraph({ children: [new PageBreak()] }));

  // Main Portrait Body Children
  const mainChildren: Array<Paragraph | Table> = [];

  if (options.includeBab1) {
    mainChildren.push(headingParagraph('BAB I — PENDAHULUAN'));
    mainChildren.push(headingParagraph('1.1 Latar Belakang', HeadingLevel.HEADING_2));
    mainChildren.push(
      bodyParagraph(
        `Analisis struktur merupakan fondasi utama dalam rekayasa teknik sipil untuk menjamin keamanan, kestabilan, dan kelayakan layan suatu komponen konstruksi terhadap beban yang bekerja. Melalui pemahaman distribusi gaya aksial (N), gaya geser (Q), momen lentur (M), serta perilaku deformasi, perencana dapat menentukan dimensi penampang dan kekuatan material yang efisien.`
      )
    );
    mainChildren.push(headingParagraph('1.2 Deskripsi Permasalahan', HeadingLevel.HEADING_2));
    mainChildren.push(bodyParagraph(model.problemText || `Analisis struktur ${model.title}.`));
    mainChildren.push(headingParagraph('1.3 Tujuan Penyelesaian', HeadingLevel.HEADING_2));
    mainChildren.push(
      bodyParagraph(
        `Menghitung reaksi tumpuan, memverifikasi keseimbangan statis, memetakan diagram gaya normal (N), gaya geser (Q), dan momen lentur (M), serta mengevaluasi defleksi dan tegangan maksimum struktur menggunakan metode komputasi ${result.determinacy.methodUsed}.`
      )
    );
  }

  if (options.includeBab2) {
    mainChildren.push(headingParagraph('BAB II — IDENTIFIKASI SOAL'));
    if (model.sourceImageDataUrl && model.sourceImageDataUrl.startsWith('data:image/')) {
      try {
        mainChildren.push(headingParagraph('2.1 Gambar Soal Asli', HeadingLevel.HEADING_2));
        const srcBytes = dataUrlToUint8Array(model.sourceImageDataUrl);
        mainChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
              new ImageRun({
                data: srcBytes,
                transformation: { width: 420, height: 220 },
                type: detectDocxImageType(model.sourceImageDataUrl),
              }),
            ],
          })
        );
      } catch {
        // ignore if unsupported format
      }
    }

    mainChildren.push(headingParagraph('2.2 Data Diketahui & Identifikasi Struktur', HeadingLevel.HEADING_2));
    mainChildren.push(
      bodyParagraph(
        `Jenis Struktur: ${model.structureType.toUpperCase()} · Klasifikasi: ${result.determinacy.classification} (Derajat = ${result.determinacy.degree}). Material: ${model.materialName}.`
      )
    );
    mainChildren.push(
      bodyParagraph(
        `Titik Simpul & Tumpuan: ${model.nodes
          .map((n) => `${n.label}(${n.x}m, ${n.y}m; ${n.support})`)
          .join(', ')}.`
      )
    );
    mainChildren.push(headingParagraph('2.3 Asumsi Perhitungan', HeadingLevel.HEADING_2));
    for (const a of model.assumptions) {
      mainChildren.push(bodyParagraph(`• ${a}`, false, 80));
    }
  }

  if (options.includeBab3) {
    mainChildren.push(headingParagraph('BAB III — PEMBAHASAN DAN PERHITUNGAN MANUAL'));
    for (const step of result.steps) {
      mainChildren.push(
        headingParagraph(`3.${step.number} ${step.title}`, HeadingLevel.HEADING_2)
      );
      mainChildren.push(bodyParagraph(step.concept, false, 60));
      if (step.latexEquations.length > 0) {
        for (const eq of step.latexEquations) {
          mainChildren.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { line: 360, after: 80 },
              children: [
                new TextRun({
                  text: latexToReadableWordMath(eq),
                  font: 'Times New Roman',
                  size: 22,
                  italics: true,
                  color: '000000',
                }),
              ],
            })
          );
        }
      }
      mainChildren.push(bodyParagraph(`Hasil: ${step.resultSummary}`, true, 120));
    }

    const segments = buildManualSegments(model, result);
    if (segments.length > 0) {
      mainChildren.push(
        headingParagraph('3.18 Tabel Persamaan Gaya Dalam Per Segmen (Manual)', HeadingLevel.HEADING_2)
      );
      mainChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                makeCell('Elemen', true),
                makeCell('Interval', true),
                makeCell('Persamaan Q(x)', true),
                makeCell('Persamaan M(x)', true),
                makeCell('Titik Kritis (Q=0)', true),
              ],
            }),
            ...segments.map(
              (sg) =>
                new TableRow({
                  children: [
                    makeCell(sg.memberLabel),
                    makeCell(sg.intervalLabel),
                    makeCell(sg.qEquationPlain),
                    makeCell(sg.mEquationPlain),
                    makeCell(
                      sg.xZeroShear !== undefined && sg.mZeroShear !== undefined
                        ? `x*=${sg.xZeroShear.toFixed(3)} m ⇒ M=${sg.mZeroShear.toFixed(2)} kNm`
                        : `${sg.mStart.toFixed(2)} → ${sg.mEnd.toFixed(2)} kNm`
                    ),
                  ],
                })
            ),
          ],
        })
      );
    }

    const indeterminateRes = computeIndeterminateMethods(model, result);
    if (indeterminateRes.applicable && indeterminateRes.members.length > 0) {
      mainChildren.push(
        headingParagraph('3.19 Verifikasi Metode Cross (Distribusi Momen) & Slope Deflection', HeadingLevel.HEADING_2)
      );
      mainChildren.push(
        bodyParagraph(
          `Metode Cross konvergen dalam ${indeterminateRes.iterationsUsed} siklus${
            indeterminateRes.hasSignificantSway
              ? ' (catatan: struktur memiliki goyangan lateral ψ sehingga Slope Deflection & FEM digunakan sebagai rujukan utama).'
              : ` dengan selisih maksimum terhadap Slope Deflection sebesar ${indeterminateRes.maxCrossVsSlopeDiffKNm.toFixed(3)} kNm.`
          }`,
          false,
          80
        )
      );
      mainChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                makeCell('Tahap / Siklus', true),
                ...indeterminateRes.memberEndKeys.slice(0, 6).map((c) => makeCell(c.label, true, AlignmentType.RIGHT)),
              ],
            }),
            ...indeterminateRes.cycles.slice(0, 14).map(
              (row) =>
                new TableRow({
                  children: [
                    makeCell(row.step, row.type === 'Total'),
                    ...indeterminateRes.memberEndKeys.slice(0, 6).map((c) => {
                      const val = row.values[c.key];
                      const txt =
                        val !== undefined && (Math.abs(val) >= 0.005 || row.type === 'Total' || row.type === 'FEM')
                          ? val.toFixed(2)
                          : '-';
                      return makeCell(txt, row.type === 'Total', AlignmentType.RIGHT);
                    }),
                  ],
                })
            ),
          ],
        })
      );
      mainChildren.push(
        bodyParagraph(
          `Ringkasan Persamaan Slope Deflection: ${indeterminateRes.slopeDeflection
            .map((sd) => `${sd.equationStartPlain}; ${sd.equationEndPlain}`)
            .join(' | ')}`,
          false,
          100
        )
      );
    }

    // Portrait diagrams inline if landscape is NOT selected
    if (!options.landscapeWideDiagrams && diagramItems.length > 0) {
      const diagSecNo = indeterminateRes.applicable && indeterminateRes.members.length > 0 ? '3.20' : '3.19';
      mainChildren.push(headingParagraph(`${diagSecNo} Visualisasi Diagram Struktur`, HeadingLevel.HEADING_2));
      for (const diag of diagramItems) {
        const bytes = dataUrlToUint8Array(diag.dataUrl);
        mainChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 120, after: 60 },
            children: [
              new ImageRun({
                data: bytes,
                transformation: { width: 470, height: 190 },
                type: 'png',
              }),
            ],
          })
        );
        mainChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: diag.caption,
                font: 'Times New Roman',
                size: 22,
                italics: true,
                color: '000000',
              }),
            ],
          })
        );
      }
    }
  }

  if (options.includeBab4) {
    mainChildren.push(headingParagraph('BAB IV — HASIL DAN ANALISIS'));
    mainChildren.push(headingParagraph('4.1 Tabel Reaksi Tumpuan', HeadingLevel.HEADING_2));
    mainChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              makeCell('Tumpuan', true),
              makeCell('Jenis', true),
              makeCell('Rx (kN)', true, AlignmentType.RIGHT),
              makeCell('Ry (kN)', true, AlignmentType.RIGHT),
              makeCell('Mz (kNm)', true, AlignmentType.RIGHT),
            ],
          }),
          ...result.reactions.map(
            (r) =>
              new TableRow({
                children: [
                  makeCell(r.label),
                  makeCell(r.support),
                  makeCell(r.Rx.toFixed(3), false, AlignmentType.RIGHT),
                  makeCell(r.Ry.toFixed(3), false, AlignmentType.RIGHT),
                  makeCell(r.Mz.toFixed(3), false, AlignmentType.RIGHT),
                ],
              })
          ),
        ],
      })
    );

    mainChildren.push(headingParagraph('4.2 Tabel Gaya Dalam pada Titik Kritis', HeadingLevel.HEADING_2));
    mainChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              makeCell('Titik', true),
              makeCell('Jarak s (m)', true, AlignmentType.RIGHT),
              makeCell('Gaya Normal N (kN)', true, AlignmentType.RIGHT),
              makeCell('Gaya Geser Q (kN)', true, AlignmentType.RIGHT),
              makeCell('Momen M (kNm)', true, AlignmentType.RIGHT),
            ],
          }),
          ...result.criticalPoints.slice(0, 14).map(
            (pt) =>
              new TableRow({
                children: [
                  makeCell(pt.label),
                  makeCell(pt.s.toFixed(2), false, AlignmentType.RIGHT),
                  makeCell(pt.N.toFixed(2), false, AlignmentType.RIGHT),
                  makeCell(pt.Q.toFixed(2), false, AlignmentType.RIGHT),
                  makeCell(pt.M.toFixed(2), false, AlignmentType.RIGHT),
                ],
              })
          ),
        ],
      })
    );

    mainChildren.push(headingParagraph('4.3 Interpretasi Perilaku Struktur', HeadingLevel.HEADING_2));
    mainChildren.push(
      bodyParagraph(
        `Berdasarkan hasil solver, nilai momen lentur positif maksimum tercatat sebesar ${result.extrema.maxM.toFixed(2)} kNm dan momen negatif maksimum sebesar ${result.extrema.minM.toFixed(2)} kNm. Gaya geser maksimum absolut sebesar ${Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)).toFixed(2)} kN. Lendutan maksimum struktur sebesar ${result.extrema.maxDeflectionMM.toFixed(3)} mm dengan tegangan serat kombinasi maksimum ${result.extrema.maxStressMPa.toFixed(2)} MPa.`
      )
    );

    if (resolvedTaskAnswers.length > 0) {
      mainChildren.push(
        headingParagraph('4.4 Jawaban Lengkap Setiap Pertanyaan Soal', HeadingLevel.HEADING_2)
      );
      if (model.materialNotes && model.materialNotes.length > 0) {
        mainChildren.push(bodyParagraph(`Data Material: ${model.materialNotes.join(' · ')}`, false, 60));
      }
      if (comboInfo) {
        mainChildren.push(
          bodyParagraph(
            `Evaluasi Kombinasi Beban (${comboInfo.formula}): q_u = ${comboInfo.qu.toFixed(2)} kN/m.`,
            true,
            80
          )
        );
      }
      for (const ans of resolvedTaskAnswers) {
        mainChildren.push(
          bodyParagraph(
            `Soal ${ans.number}${ans.weightPercent ? ` (${ans.weightPercent}%)` : ''}: ${ans.question}`,
            true,
            40
          )
        );
        mainChildren.push(bodyParagraph(`Jawaban: ${ans.summaryAnswer}`, false, 40));
        ans.calculationSteps.forEach((st, idx) => {
          mainChildren.push(bodyParagraph(`  ${idx + 1}) ${latexToReadableWordMath(st)}`, false, 30));
        });
      }
      mainChildren.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: [
                makeCell('No', true, AlignmentType.CENTER),
                makeCell('Pertanyaan Soal', true),
                makeCell('Ringkasan Jawaban', true),
              ],
            }),
            ...resolvedTaskAnswers.map(
              (ans) =>
                new TableRow({
                  children: [
                    makeCell(ans.number, true, AlignmentType.CENTER),
                    makeCell(ans.question),
                    makeCell(ans.summaryAnswer),
                  ],
                })
            ),
          ],
        })
      );
    }
  }

  if (options.includeBab5) {
    const conclusion = buildManualConclusion(model, result);
    mainChildren.push(headingParagraph('BAB V — KESIMPULAN AKHIR'));
    conclusion.bulletPoints.forEach((bp, idx) => {
      mainChildren.push(bodyParagraph(`${idx + 1}. ${bp}`, false, 100));
    });
    mainChildren.push(
      bodyParagraph(
        `Catatan: Seluruh perhitungan manual, verifikasi FEM, dan grafik pada laporan ini disusun melalui platform edukasi SURYASTRUCT AI.`
      )
    );
  }

  const sharedHeader = new Header({
    children: [
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({
            text: `${identity.assignmentTitle || model.title} · ${identity.course || model.course}`,
            font: 'Times New Roman',
            size: 18,
            color: '444444',
          }),
        ],
      }),
    ],
  });

  const sharedFooter = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            text: 'Halaman ',
            font: 'Times New Roman',
            size: 20,
            color: '000000',
          }),
          new TextRun({
            children: [PageNumber.CURRENT],
            font: 'Times New Roman',
            size: 20,
            color: '000000',
          }),
          new TextRun({
            text: ' dari ',
            font: 'Times New Roman',
            size: 20,
            color: '000000',
          }),
          new TextRun({
            children: [PageNumber.TOTAL_PAGES],
            font: 'Times New Roman',
            size: 20,
            color: '000000',
          }),
        ],
      }),
    ],
  });

  const sections: ISectionOptions[] = [
    {
      properties: {
        page: {
          size: { width: A4_W, height: A4_H, orientation: PageOrientation.PORTRAIT },
          margin: { top: MARGIN_STD, bottom: MARGIN_STD, left: MARGIN_LEFT, right: MARGIN_STD },
        },
      },
      children: coverChildren,
    },
    {
      properties: {
        page: {
          size: { width: A4_W, height: A4_H, orientation: PageOrientation.PORTRAIT },
          margin: { top: MARGIN_STD, bottom: MARGIN_STD, left: MARGIN_LEFT, right: MARGIN_STD },
        },
      },
      headers: { default: sharedHeader },
      footers: { default: sharedFooter },
      children: mainChildren,
    },
  ];

  // Landscape appendix section for wide diagrams when requested
  if (options.landscapeWideDiagrams && diagramItems.length > 0) {
    const landscapeChildren: Paragraph[] = [
      headingParagraph('LAMPIRAN — DIAGRAM MEKANIKA TEKNIK & FEM (LANDSCAPE)'),
    ];
    for (const diag of diagramItems) {
      const bytes = dataUrlToUint8Array(diag.dataUrl);
      landscapeChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 120, after: 80 },
          children: [
            new ImageRun({
              data: bytes,
              transformation: { width: 690, height: 276 },
              type: 'png',
            }),
          ],
        })
      );
      landscapeChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 200 },
          children: [
            new TextRun({
              text: diag.caption,
              font: 'Times New Roman',
              size: 22,
              italics: true,
              color: '000000',
            }),
          ],
        })
      );
    }

    sections.push({
      properties: {
        page: {
          size: { width: A4_W, height: A4_H, orientation: PageOrientation.LANDSCAPE },
          margin: { top: MARGIN_STD, bottom: MARGIN_STD, left: MARGIN_LEFT, right: MARGIN_STD },
        },
      },
      headers: { default: sharedHeader },
      footers: { default: sharedFooter },
      children: landscapeChildren,
    });
  }

  const doc = new Document({ sections });
  return Packer.toBlob(doc);
}

export async function generatePdfReportBlob(
  identity: StudentIdentity,
  model: StructuralModel,
  result: AnalysisResult,
  options: ReportOptions
): Promise<Blob> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const leftM = 40;
  const maxW = 140;

  // Cover
  pdf.setFont('times', 'bold');
  pdf.setFontSize(14);
  pdf.text((identity.university || 'UNIVERSITAS TEKNIK').toUpperCase(), 105, 45, { align: 'center' });
  pdf.text((identity.faculty || 'FAKULTAS TEKNIK').toUpperCase(), 105, 53, { align: 'center' });
  pdf.text((identity.department || 'PROGRAM STUDI TEKNIK SIPIL').toUpperCase(), 105, 61, { align: 'center' });

  pdf.setFontSize(16);
  pdf.text('LAPORAN TUGAS ANALISIS STRUKTUR', 105, 100, { align: 'center' });
  pdf.setFontSize(14);
  pdf.text((identity.assignmentTitle || model.title).toUpperCase(), 105, 112, { align: 'center', maxWidth: 150 });

  pdf.setFont('times', 'normal');
  pdf.setFontSize(12);
  pdf.text(`Mata Kuliah: ${identity.course || model.course}`, 105, 128, { align: 'center' });
  pdf.text(`Nama: ${identity.studentName || '-'}`, 105, 165, { align: 'center' });
  pdf.text(`NIM: ${identity.nim || '-'}`, 105, 173, { align: 'center' });
  if (identity.lecturer) {
    pdf.text(`Dosen Pengampu: ${identity.lecturer}`, 105, 185, { align: 'center' });
  }
  pdf.text(`${identity.academicYear || '2026/2027'}`, 105, 250, { align: 'center' });

  // Page 2: Results & Diagrams
  pdf.addPage();
  let y = 30;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(13);
  pdf.text('HASIL PERHITUNGAN & ANALISIS STRUKTUR', leftM, y);
  y += 10;

  pdf.setFont('times', 'normal');
  pdf.setFontSize(11);
  const lines = pdf.splitTextToSize(
    `Klasifikasi: ${result.determinacy.classification} (${result.determinacy.methodUsed}). Keseimbangan: ΣFy=${result.equilibriumCheck.sumFy.toFixed(4)} kN, ΣM=${result.equilibriumCheck.sumM.toFixed(4)} kNm.`,
    maxW
  );
  pdf.text(lines, leftM, y);
  y += lines.length * 6 + 6;

  for (const r of result.reactions) {
    pdf.text(`Tumpuan ${r.label} (${r.support}): Rx = ${r.Rx.toFixed(2)} kN, Ry = ${r.Ry.toFixed(2)} kN, Mz = ${r.Mz.toFixed(2)} kNm`, leftM, y);
    y += 6;
  }

  y += 4;
  const diagKinds: Array<{ en: boolean; k: DiagramKind }> = [
    { en: options.includeFbd, k: 'FBD' },
    { en: options.includeNormal, k: 'N' },
    { en: options.includeShear, k: 'Q' },
    { en: options.includeMoment, k: 'M' },
    { en: options.includeDeform, k: 'DEFORM' },
    { en: options.includeFemMesh, k: 'MESH' },
    { en: options.includeStress, k: 'STRESS' },
  ];
  for (const dk of diagKinds) {
    if (!dk.en) continue;
    const png = await renderReportDiagramPng(model, result, dk.k, 1200, 480);
    if (png) {
      if (y + 62 > 265) {
        pdf.addPage();
        y = 30;
      }
      pdf.addImage(png, 'PNG', leftM, y, maxW, 56);
      y += 62;
    }
  }

  // Question-by-Question Answers in PDF
  const pdfTaskAnswers = mergeTaskAnswers(
    analyzeRequestedTasks(model, result),
    model.taskAnswers
  );
  if (pdfTaskAnswers.length > 0) {
    if (y + 30 > 265) {
      pdf.addPage();
      y = 30;
    }
    y += 4;
    pdf.setFont('times', 'bold');
    pdf.setFontSize(12);
    pdf.text('JAWABAN LENGKAP SETIAP PERTANYAAN SOAL', leftM, y);
    y += 7;
    pdf.setFontSize(10);
    for (const ans of pdfTaskAnswers) {
      const qLines = pdf.splitTextToSize(
        `Soal ${ans.number}${ans.weightPercent ? ` (${ans.weightPercent}%)` : ''}: ${ans.question}`,
        maxW
      );
      if (y + qLines.length * 4.8 > 270) {
        pdf.addPage();
        y = 30;
      }
      pdf.setFont('times', 'bold');
      pdf.text(qLines, leftM, y);
      y += qLines.length * 4.8 + 1;
      pdf.setFont('times', 'normal');
      const aLines = pdf.splitTextToSize(`Jawaban: ${ans.summaryAnswer}`, maxW);
      if (y + aLines.length * 4.6 > 272) {
        pdf.addPage();
        y = 30;
      }
      pdf.text(aLines, leftM, y);
      y += aLines.length * 4.6 + 3;
    }
  }

  // Final Conclusion Page / Section in PDF
  const conclusion = buildManualConclusion(model, result);
  if (y + 55 > 265) {
    pdf.addPage();
    y = 30;
  }
  y += 4;
  pdf.setFont('times', 'bold');
  pdf.setFontSize(12);
  pdf.text('KESIMPULAN AKHIR ANALISIS STRUKTUR', leftM, y);
  y += 7;
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  conclusion.bulletPoints.forEach((bp, idx) => {
    const wrapped = pdf.splitTextToSize(`${idx + 1}. ${bp}`, maxW);
    if (y + wrapped.length * 5 > 272) {
      pdf.addPage();
      y = 30;
    }
    pdf.text(wrapped, leftM, y);
    y += wrapped.length * 5 + 2.5;
  });

  return pdf.output('blob');
}

export function exportCsvTable(model: StructuralModel, result: AnalysisResult): string {
  const rows: string[] = [
    'Member,s (m),x (m),y (m),N (kN),Q (kN),M (kNm),Deflection (mm),Stress (MPa)',
  ];
  for (const md of result.memberDiagrams) {
    for (const s of md.samples) {
      rows.push(
        [
          `"${md.label}"`,
          s.s.toFixed(4),
          s.x.toFixed(4),
          s.y.toFixed(4),
          s.N.toFixed(4),
          s.Q.toFixed(4),
          s.M.toFixed(4),
          (Math.hypot(s.dx, s.dy) * 1000).toFixed(4),
          s.stressMPa.toFixed(4),
        ].join(',')
      );
    }
  }
  return rows.join('\n');
}

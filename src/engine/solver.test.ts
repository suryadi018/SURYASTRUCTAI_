import test from 'node:test';
import assert from 'node:assert/strict';
import { solveStructure } from './solver';
import { computeSectionCut } from './sectionCut';
import { buildManualConclusion, buildManualSegments } from './steps';
import { SAMPLE_MODELS } from './presets';
import { generateExcelWorkbook } from '../reports/excelGenerator';
import type { StructuralModel, StudentIdentity } from './types';

test('Simply supported beam with center point load matches exact closed-form mechanics', () => {
  const L = 6;
  const P = 30; // kN
  const E = 200; // GPa
  const I = 10000; // cm^4 -> EI = 200 * 10000 * 0.01 = 20000 kNm^2
  const EI = 20000;

  const model: StructuralModel = {
    id: 'test_ss_point',
    title: 'Test SS Beam Point Load',
    course: 'Statika',
    structureType: 'beam',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 8,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E, A: 50, I, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'point', memberId: 'm1', positionRatio: 0.5, magnitude: P, angleDeg: 90 },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true);
  assert.equal(res.equilibriumCheck.balanced, true);
  assert.equal(res.determinacy.classification, 'Statis Tertentu');

  const rA = res.reactions.find((r) => r.nodeId === 'A')!;
  const rB = res.reactions.find((r) => r.nodeId === 'B')!;
  assert.ok(Math.abs(rA.Ry - 15) < 1e-4);
  assert.ok(Math.abs(rB.Ry - 15) < 1e-4);
  assert.ok(Math.abs(res.extrema.maxM - (P * L) / 4) < 1e-3);

  const expectedDeflMM = ((P * Math.pow(L, 3)) / (48 * EI)) * 1000;
  assert.ok(Math.abs(res.extrema.maxDeflectionMM - expectedDeflMM) < 1e-3);
});

test('Simply supported beam with UDL matches qL/2, qL^2/8, and 5qL^4/(384EI)', () => {
  const L = 8;
  const q = 12; // kN/m
  const E = 200;
  const I = 15000; // EI = 30000 kNm^2
  const EI = 30000;

  const model: StructuralModel = {
    id: 'test_ss_udl',
    title: 'Test SS UDL',
    course: 'Statika',
    structureType: 'beam',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 12,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E, A: 60, I, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'distributed', memberId: 'm1', startRatio: 0, endRatio: 1, startMag: q, endMag: q },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true);
  assert.equal(res.equilibriumCheck.balanced, true);
  assert.ok(Math.abs(res.reactions[0].Ry - (q * L) / 2) < 1e-3);
  assert.ok(Math.abs(res.extrema.maxM - (q * L * L) / 8) < 1e-2);

  const expectedDeflMM = ((5 * q * Math.pow(L, 4)) / (384 * EI)) * 1000;
  assert.ok(Math.abs(res.extrema.maxDeflectionMM - expectedDeflMM) < 0.05);
});

test('Cantilever beam with tip load matches exact Ry=P, M=-PL, and PL^3/(3EI)', () => {
  const L = 4;
  const P = 20;
  const E = 200;
  const I = 10000; // EI = 20000
  const EI = 20000;

  const model: StructuralModel = {
    id: 'test_cantilever',
    title: 'Cantilever',
    course: 'Mekanika',
    structureType: 'cantilever',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 8,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'fixed' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'none' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E, A: 50, I, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'point', memberId: 'm1', positionRatio: 1, magnitude: P, angleDeg: 90 },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true);
  assert.equal(res.equilibriumCheck.balanced, true);
  const rA = res.reactions[0];
  assert.ok(Math.abs(rA.Ry - P) < 1e-3);
  assert.ok(Math.abs(rA.Mz - P * L) < 1e-3); // CCW support reaction moment = +PL
  assert.ok(Math.abs(res.extrema.minM - (-P * L)) < 1e-2);

  const expectedDeflMM = ((P * Math.pow(L, 3)) / (3 * EI)) * 1000;
  assert.ok(Math.abs(res.extrema.maxDeflectionMM - expectedDeflMM) < 1e-2);
});

test('2-span continuous beam under uniform load matches indeterminate exact solution', () => {
  const L = 5;
  const q = 10;
  const model: StructuralModel = {
    id: 'test_cont',
    title: 'Continuous',
    course: 'AS2',
    structureType: 'continuous_beam',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 10,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'roller' },
      { id: 'C', label: 'C', x: 2 * L, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E: 200, A: 50, I: 10000, h: 300, memberType: 'beam' },
      { id: 'm2', label: 'BC', startNodeId: 'B', endNodeId: 'C', E: 200, A: 50, I: 10000, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'distributed', memberId: 'm1', startRatio: 0, endRatio: 1, startMag: q, endMag: q },
      { id: 'l2', type: 'distributed', memberId: 'm2', startRatio: 0, endRatio: 1, startMag: q, endMag: q },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true);
  assert.equal(res.determinacy.classification, 'Statis Tak Tentu');
  assert.equal(res.equilibriumCheck.balanced, true);

  // Classic 2-span equal UDL: R_A = R_C = 3/8 qL, R_B = 10/8 qL = 1.25 qL, M_B = -qL^2 / 8
  const rA = res.reactions.find((r) => r.nodeId === 'A')!;
  const rB = res.reactions.find((r) => r.nodeId === 'B')!;
  assert.ok(Math.abs(rA.Ry - (3 / 8) * q * L) < 0.05);
  assert.ok(Math.abs(rB.Ry - (5 / 4) * q * L) < 0.05);
  assert.ok(Math.abs(res.extrema.minM - (-(q * L * L) / 8)) < 0.05);
});

test('All sample presets solve cleanly and satisfy equilibrium', () => {
  for (const preset of SAMPLE_MODELS) {
    const res = solveStructure(preset);
    assert.equal(res.valid, true, `Preset ${preset.id} failed: ${res.error}`);
    assert.equal(res.equilibriumCheck.balanced, true, `Preset ${preset.id} failed equilibrium`);
    assert.ok(res.steps.length === 17);
  }
});

test('Interactive section cut computes exact midspan values', () => {
  const preset = SAMPLE_MODELS[0];
  const res = solveStructure(preset);
  const cut = computeSectionCut(preset, res, 'm1', 3);
  assert.ok(cut !== null);
  assert.ok(cut.equations.sumMLatex.includes('M(3.00'));
});

test('Unstable mechanism is properly detected and still generates full diagnostic diagrams, FEM mesh & steps', () => {
  const unstable: StructuralModel = {
    ...SAMPLE_MODELS[0],
    nodes: [
      { id: 'nA', label: 'A', x: 0, y: 0, support: 'roller' },
      { id: 'nB', label: 'B', x: 6, y: 0, support: 'roller' },
    ],
    loads: [
      { id: 'nl_fx', type: 'nodal', nodeId: 'nB', fx: 10, fy: -20, mz: 0, label: 'Fx=10 kN' },
    ],
  };
  const res = solveStructure(unstable);
  assert.equal(res.valid, false);
  assert.ok(res.error && res.error.length > 10);
  assert.ok(res.instability?.isSingular);
  assert.ok(res.instability!.unrestrainedAxes.includes('Fx'));
  assert.ok(res.instability!.reasons.length >= 1);
  assert.ok(res.instability!.fixSuggestions.length >= 1);
  assert.ok(res.memberDiagrams.length > 0);
  assert.ok(res.femNodes.length > 0);
  assert.ok(res.femElements.length > 0);
  assert.equal(res.steps.length, 17);
});

test('ITB FTSL 2024 compound truss solves when properly supported and diagnoses cleanly when all rollers', () => {
  const buildItbTruss = (pinBottomRight: boolean): StructuralModel => {
    const nodes: StructuralModel['nodes'] = [
      // Left tapered tower (Y,Z at y=0 up to D,H_top at y=10)
      { id: 'nY', label: 'Y', x: 0, y: 0, support: 'roller' },
      { id: 'nZ', label: 'Z', x: 4, y: 0, support: 'roller' },
      { id: 'nW', label: 'W', x: 0, y: 2, support: 'none' },
      { id: 'nX', label: 'X', x: 4, y: 2, support: 'none' },
      { id: 'nA', label: 'A', x: 0, y: 4, support: 'none' },
      { id: 'nE', label: 'E', x: 4, y: 4, support: 'none' },
      { id: 'nB', label: 'B', x: 2 / 3, y: 6, support: 'none' },
      { id: 'nF', label: 'F', x: 4, y: 6, support: 'none' },
      { id: 'nG', label: 'G', x: 4 / 3, y: 8, support: 'none' },
      { id: 'nC', label: 'C', x: 4, y: 8, support: 'none' },
      { id: 'nD', label: 'D', x: 2, y: 10, support: 'none' },
      { id: 'nH_top', label: 'H_atas', x: 4, y: 10, support: 'none' },
      // Right tower (H_bot at x=8,y=0 up to O,V at y=14)
      { id: 'nH_bot', label: 'H_bawah', x: 8, y: 0, support: pinBottomRight ? 'pin' : 'roller' },
      { id: 'nI', label: 'I', x: 7, y: 2, support: 'none' },
      { id: 'nP', label: 'P', x: 9, y: 2, support: 'none' },
      { id: 'nJ', label: 'J', x: 7, y: 4, support: 'none' },
      { id: 'nQ', label: 'Q', x: 9, y: 4, support: 'none' },
      { id: 'nK', label: 'K', x: 7, y: 6, support: 'none' },
      { id: 'nR', label: 'R', x: 9, y: 6, support: 'none' },
      { id: 'nL', label: 'L', x: 7, y: 8, support: 'none' },
      { id: 'nS', label: 'S', x: 9, y: 8, support: 'none' },
      { id: 'nM', label: 'M', x: 7, y: 10, support: 'none' },
      { id: 'nT', label: 'T', x: 9, y: 10, support: 'none' },
      { id: 'nN', label: 'N', x: 7, y: 12, support: 'none' },
      { id: 'nU', label: 'U', x: 9, y: 12, support: 'none' },
      { id: 'nO', label: 'O', x: 7, y: 14, support: 'none' },
      { id: 'nV', label: 'V', x: 9, y: 14, support: 'none' },
    ];

    const pairs: Array<[string, string, string]> = [
      // Left tower
      ['nY', 'nZ', 'YZ'], ['nY', 'nW', 'YW'], ['nZ', 'nX', 'ZX'], ['nW', 'nX', 'WX'], ['nW', 'nZ', 'WZ'],
      ['nW', 'nA', 'WA'], ['nX', 'nE', 'XE'], ['nA', 'nE', 'AE'], ['nA', 'nX', 'AX'],
      ['nA', 'nB', 'AB'], ['nE', 'nF', 'EF'], ['nB', 'nF', 'BF'], ['nE', 'nB', 'EB'],
      ['nB', 'nG', 'BG'], ['nF', 'nC', 'FC'], ['nG', 'nC', 'GC'], ['nG', 'nF', 'GF'],
      ['nG', 'nD', 'GD'], ['nC', 'nH_top', 'CH'], ['nD', 'nH_top', 'DH'], ['nD', 'nC', 'DC'],
      // 3 Horizontal ties
      ['nX', 'nI', 'XI'], ['nF', 'nK', 'FK'], ['nH_top', 'nM', 'HM'],
      // Right tower
      ['nH_bot', 'nI', 'HI'], ['nH_bot', 'nP', 'HP'], ['nI', 'nP', 'IP'],
      ['nI', 'nJ', 'IJ'], ['nP', 'nQ', 'PQ'], ['nJ', 'nQ', 'JQ'], ['nI', 'nQ', 'IQ'],
      ['nJ', 'nK', 'JK'], ['nQ', 'nR', 'QR'], ['nK', 'nR', 'KR'], ['nJ', 'nR', 'JR'],
      ['nK', 'nL', 'KL'], ['nR', 'nS', 'RS'], ['nL', 'nS', 'LS'], ['nK', 'nS', 'KS'],
      ['nL', 'nM', 'LM'], ['nS', 'nT', 'ST'], ['nM', 'nT', 'MT'], ['nL', 'nT', 'LT'],
      ['nM', 'nN', 'MN'], ['nT', 'nU', 'TU'], ['nN', 'nU', 'NU'], ['nM', 'nU', 'MU'],
      ['nN', 'nO', 'NO'], ['nU', 'nV', 'UV'], ['nO', 'nV', 'OV'], ['nN', 'nV', 'NV'],
    ];

    const members: StructuralModel['members'] = pairs.map(([s, e, lbl], i) => ({
      id: `m_${i + 1}`,
      label: lbl,
      startNodeId: s,
      endNodeId: e,
      E: 200,
      A: 53.8,
      I: 8356,
      h: 300,
      memberType: 'truss',
    }));

    const loads: StructuralModel['loads'] = [
      ...['nP', 'nQ', 'nR', 'nS', 'nT', 'nU', 'nV'].map((nid, idx) => ({
        id: `fx_${idx}`,
        type: 'nodal' as const,
        nodeId: nid,
        fx: 10,
        fy: nid === 'nV' ? -30 : 0,
        mz: 0,
        label: nid === 'nV' ? '10 kN ->, 30 kN ↓' : '10 kN ->',
      })),
      { id: 'fy_O', type: 'nodal', nodeId: 'nO', fx: 0, fy: -30, mz: 0, label: '30 kN ↓' },
    ];

    return {
      id: 'test_itb_2024',
      title: 'Rangka Batang Majemuk ITB FTSL 2024',
      course: 'Analisis Struktur',
      structureType: 'truss',
      materialName: 'Baja BJ-37',
      units: { force: 'kN', length: 'm' },
      problemText: 'Soal #3 FTSL ITB 2024',
      meshRefinement: 4,
      assumptions: [],
      nodes,
      members,
      loads,
    };
  };

  // Case A: Pin support at H_bot -> fully valid & balanced
  const resValid = solveStructure(buildItbTruss(true));
  assert.equal(resValid.valid, true, resValid.error);
  assert.equal(resValid.equilibriumCheck.balanced, true);
  const rH = resValid.reactions.find((r) => r.nodeId === 'nH_bot')!;
  assert.ok(Math.abs(rH.Rx + 70) < 0.05); // Sum Fx = 0 => Hx = -70 kN

  // Case B: All 3 supports misread as rollers -> singular, yet diagrams + FEM + 17 diagnostic steps remain populated!
  const resSingular = solveStructure(buildItbTruss(false));
  assert.equal(resSingular.valid, false);
  assert.ok(resSingular.instability?.isSingular);
  assert.ok(resSingular.instability!.unrestrainedAxes.includes('Fx'));
  assert.equal(resSingular.memberDiagrams.length, 51);
  assert.ok(resSingular.femNodes.length > 0);
  assert.ok(resSingular.femElements.length > 0);
  assert.equal(resSingular.steps.length, 17);
});

test('Manual calculation segments derive explicit equations and Q=0 critical moment', () => {
  const preset = SAMPLE_MODELS[0];
  const res = solveStructure(preset);
  const segments = buildManualSegments(preset, res);
  assert.ok(segments.length >= 2);
  assert.ok(segments.some((sg) => sg.xZeroShear !== undefined && sg.mZeroShear !== undefined));

  const step8 = res.steps.find((s) => s.number === 8)!;
  assert.ok(step8.latexEquations.some((eq) => eq.includes('\\sum M_')));

  const conclusion = buildManualConclusion(preset, res);
  assert.ok(conclusion.bulletPoints.length >= 5);
});

test('Excel workbook generates linked cross-sheet formulas and A4 margins (3cm left, 2cm other)', async () => {
  const preset = SAMPLE_MODELS[0];
  const res = solveStructure(preset);
  const identity: StudentIdentity = {
    studentName: 'Suryadi',
    nim: '2105110042',
    assignmentTitle: 'Tugas Analisis Struktur',
    course: 'Mekanika Teknik I',
    lecturer: 'Dosen Pengampu',
    department: 'Teknik Sipil',
    faculty: 'Fakultas Teknik',
    university: 'Universitas Teknik',
    academicYear: '2026/2027',
    submissionDate: '2026-12-10',
  };

  const wb = await generateExcelWorkbook(identity, preset, res, []);
  assert.equal(wb.worksheets.length, 6);
  assert.ok(wb.getWorksheet('Jawaban Pertanyaan Soal'), 'Missing Jawaban Pertanyaan Soal worksheet');

  const cmToInch = 1 / 2.54;
  for (const ws of wb.worksheets) {
    assert.equal(ws.pageSetup.paperSize, 9); // A4
    assert.ok(Math.abs((ws.pageSetup.margins?.left ?? 0) - 3 * cmToInch) < 1e-4);
    assert.ok(Math.abs((ws.pageSetup.margins?.right ?? 0) - 2 * cmToInch) < 1e-4);
    assert.ok(Math.abs((ws.pageSetup.margins?.top ?? 0) - 2 * cmToInch) < 1e-4);
    assert.ok(Math.abs((ws.pageSetup.margins?.bottom ?? 0) - 2 * cmToInch) < 1e-4);
  }

  const wsManual = wb.getWorksheet('Perhitungan Manual')!;
  const formulasFound: string[] = [];
  wsManual.eachRow((row) => {
    row.eachCell((cell) => {
      const val = cell.value as { formula?: string } | null;
      if (val && typeof val === 'object' && typeof val.formula === 'string') {
        formulasFound.push(val.formula);
      }
    });
  });
  assert.ok(formulasFound.some((f) => f.includes("'Data & Geometri'!")));
  assert.ok(formulasFound.some((f) => f.includes("'Tabel Plot N Q M'!")));

  const buf = await wb.xlsx.writeBuffer();
  assert.ok(buf.byteLength > 5000);
});

test('Hybrid cantilever + braced frame with angled column point load, nodal loads, and clockwise moment satisfies equilibrium', () => {
  const model: StructuralModel = {
    id: 'test_hybrid_loads',
    title: 'Hybrid Cantilever + Braced Frame',
    course: 'Analisis Struktur',
    structureType: 'frame',
    materialName: 'Baja BJ-37',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test hybrid loads',
    meshRefinement: 6,
    assumptions: [],
    nodes: [
      { id: 'nW', label: 'W', x: 0, y: 4, support: 'fixed' },
      { id: 'nA', label: 'A', x: 5, y: 4, support: 'none' },
      { id: 'nB', label: 'B', x: 5, y: 0, support: 'pin' },
      { id: 'nC', label: 'C', x: 11, y: 4, support: 'none' },
      { id: 'nD', label: 'D', x: 15, y: 4, support: 'none' },
      { id: 'nE', label: 'E', x: 15, y: 0, support: 'roller' },
      { id: 'nF', label: 'F', x: 11, y: 0, support: 'none' },
    ],
    members: [
      { id: 'm1', label: 'WA', startNodeId: 'nW', endNodeId: 'nA', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'beam' },
      { id: 'm2', label: 'AC', startNodeId: 'nA', endNodeId: 'nC', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm3', label: 'CD', startNodeId: 'nC', endNodeId: 'nD', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm4', label: 'BF', startNodeId: 'nB', endNodeId: 'nF', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm5', label: 'FE', startNodeId: 'nF', endNodeId: 'nE', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      // Deliberately set m6 & m8 as 'truss' initially to test solver's flexural auto-override on loaded columns
      { id: 'm6', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm7', label: 'CF', startNodeId: 'nC', endNodeId: 'nF', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm8', label: 'DE', startNodeId: 'nD', endNodeId: 'nE', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm9', label: 'BC', startNodeId: 'nB', endNodeId: 'nC', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
      { id: 'm10', label: 'FD', startNodeId: 'nF', endNodeId: 'nD', E: 200, A: 53.8, I: 8356, h: 300, memberType: 'truss' },
    ],
    loads: [
      { id: 'dl1', type: 'distributed', memberId: 'm1', startRatio: 0, endRatio: 1, startMag: 40, endMag: 40 },
      { id: 'pl1', type: 'point', memberId: 'm6', positionRatio: 0.5, magnitude: 30, angleDeg: 0 },
      { id: 'ml1', type: 'moment', memberId: 'm8', positionRatio: 0.5, magnitude: -60 },
      { id: 'nl1', type: 'nodal', nodeId: 'nC', fx: 0, fy: -50, mz: 0 },
      { id: 'nl2', type: 'nodal', nodeId: 'nD', fx: 0, fy: -20, mz: 0 },
      { id: 'nl3', type: 'nodal', nodeId: 'nF', fx: 0, fy: -25, mz: 0 },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true, res.error);
  assert.equal(res.equilibriumCheck.balanced, true);

  // Sum of vertical reactions must equal 40*5 + 50 + 20 + 25 = 295 kN upward
  const sumRy = res.reactions.reduce((acc, r) => acc + r.Ry, 0);
  assert.ok(Math.abs(sumRy - 295) < 0.05, `Expected sumRy=295, got ${sumRy}`);

  // Sum of horizontal reactions must equal -30 kN (balancing +30 kN rightward point load on AB)
  const sumRx = res.reactions.reduce((acc, r) => acc + r.Rx, 0);
  assert.ok(Math.abs(sumRx + 30) < 0.05, `Expected sumRx=-30, got ${sumRx}`);

  // Column AB (m6) and DE (m8) must show non-zero shear & bending moment from transverse/moment loads
  const m6Diag = res.memberDiagrams.find((d) => d.memberId === 'm6')!;
  const m8Diag = res.memberDiagrams.find((d) => d.memberId === 'm8')!;
  assert.ok(m6Diag.samples.some((s) => Math.abs(s.Q) > 5), 'Column AB should show non-zero shear');
  assert.ok(m8Diag.samples.some((s) => Math.abs(s.M) > 10), 'Column DE should show non-zero moment from 60 kNm');
});

import { resolvePointLoadVector } from './loadVectors';

test('Portal frame with inclined downward UDL, horizontal column UDL (left), and opposite vertical point loads solves accurately', () => {
  const model: StructuralModel = {
    id: 'test_portal_directional',
    title: 'Portal Frame A-B-C-D-E-F Directional Loads',
    course: 'Statika & Analisis Struktur',
    structureType: 'frame',
    materialName: 'Baja BJ-37',
    units: { force: 'kN', length: 'm' },
    problemText: 'Portal frame dengan beban merata vertikal di batang miring dan beban merata horizontal ke kiri di kolom',
    meshRefinement: 10,
    assumptions: [],
    nodes: [
      { id: 'nA', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'nB', label: 'B', x: 6, y: 8, support: 'none' },
      { id: 'nC', label: 'C', x: 11, y: 8, support: 'none' },
      { id: 'nD', label: 'D', x: 14, y: 8, support: 'none' },
      { id: 'nE', label: 'E', x: 16, y: 8, support: 'none' },
      { id: 'nF', label: 'F', x: 16, y: 4, support: 'roller' },
    ],
    members: [
      { id: 'mAB', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', E: 200, A: 60, I: 12000, h: 350, memberType: 'beam' },
      { id: 'mBC', label: 'BC', startNodeId: 'nB', endNodeId: 'nC', E: 200, A: 60, I: 12000, h: 350, memberType: 'beam' },
      { id: 'mCD', label: 'CD', startNodeId: 'nC', endNodeId: 'nD', E: 200, A: 60, I: 12000, h: 350, memberType: 'beam' },
      { id: 'mDE', label: 'DE', startNodeId: 'nD', endNodeId: 'nE', E: 200, A: 60, I: 12000, h: 350, memberType: 'beam' },
      { id: 'mEF', label: 'EF', startNodeId: 'nE', endNodeId: 'nF', E: 200, A: 60, I: 12000, h: 350, memberType: 'column' },
    ],
    loads: [
      // Inclined AB (L = 10 m) with 20 kN/m vertical downward -> total Fy = -200 kN
      { id: 'dlAB', type: 'distributed', memberId: 'mAB', startRatio: 0, endRatio: 1, startMag: 20, endMag: 20, direction: 'down' },
      // Downward 50 kN at C and Upward 50 kN at D (net vertical = 0, net CCW couple = +150 kNm)
      { id: 'plC', type: 'point', memberId: 'mBC', positionRatio: 1, magnitude: 50, angleDeg: 90, direction: 'down' },
      { id: 'plD', type: 'point', memberId: 'mDE', positionRatio: 0, magnitude: 50, angleDeg: -90, direction: 'up' },
      // Vertical column EF (L = 4 m) with 10 kN/m horizontal leftward -> total Fx = -40 kN
      { id: 'dlEF', type: 'distributed', memberId: 'mEF', startRatio: 0, endRatio: 1, startMag: 10, endMag: 10, direction: 'left' },
    ],
  };

  const res = solveStructure(model);
  assert.equal(res.valid, true, res.error);
  assert.equal(res.equilibriumCheck.balanced, true);

  const rA = res.reactions.find((r) => r.nodeId === 'nA')!;
  const rF = res.reactions.find((r) => r.nodeId === 'nF')!;
  const sumRx = res.reactions.reduce((acc, r) => acc + r.Rx, 0);
  const sumRy = res.reactions.reduce((acc, r) => acc + r.Ry, 0);

  // Fx_ext = -40 kN -> RAx must be +40 kN, sumRx + (-40) ≈ 0
  assert.ok(Math.abs(rA.Rx - 40) < 0.05, `Expected RAx ≈ +40, got ${rA.Rx}`);
  assert.ok(Math.abs(sumRx - 40) < 0.05, `Expected sumRx ≈ +40, got ${sumRx}`);
  assert.ok(Math.abs(rF.Rx) < 1e-4, `Expected roller RFx ≈ 0, got ${rF.Rx}`);

  // Vertical reactions must sum to +200 kN (since +50 up & -50 down cancel out)
  assert.ok(Math.abs(sumRy - 200) < 0.05, `Expected sumRy ≈ 200, got ${sumRy}`);

  // Column EF must carry non-zero shear and bending moment from lateral wind load
  const diagEF = res.memberDiagrams.find((d) => d.memberId === 'mEF')!;
  assert.ok(diagEF.samples.some((s) => Math.abs(s.Q) > 5), 'Column EF must have non-zero shear');
  assert.ok(diagEF.samples.some((s) => Math.abs(s.M) > 5), 'Column EF must have non-zero bending moment');
});

test('Negative point load magnitude behaves identically to opposite angleDeg and flips visual vector', () => {
  const vecNeg = resolvePointLoadVector(-30, 90);
  const vecUp = resolvePointLoadVector(30, -90);
  assert.ok(Math.abs(vecNeg.fx - vecUp.fx) < 1e-9);
  assert.ok(Math.abs(vecNeg.fy - vecUp.fy) < 1e-9);
  assert.ok(Math.abs(vecNeg.ux - vecUp.ux) < 1e-9);
  assert.ok(Math.abs(vecNeg.uy - 1) < 1e-9, `Expected upward visual uy=+1, got ${vecNeg.uy}`);

  const buildBeam = (magnitude: number, angleDeg: number): StructuralModel => ({
    id: `test_neg_pl_${magnitude}_${angleDeg}`,
    title: 'Negative Point Load Parity',
    course: 'Statika',
    structureType: 'beam',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 8,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: 6, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E: 200, A: 50, I: 10000, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'point', memberId: 'm1', positionRatio: 0.5, magnitude, angleDeg },
    ],
  });

  const resNeg = solveStructure(buildBeam(-30, 90));
  const resUp = solveStructure(buildBeam(30, -90));
  assert.equal(resNeg.valid, true);
  assert.equal(resUp.valid, true);
  assert.equal(resNeg.equilibriumCheck.balanced, true);

  const rANeg = resNeg.reactions.find((r) => r.nodeId === 'A')!;
  const rAUp = resUp.reactions.find((r) => r.nodeId === 'A')!;
  assert.ok(Math.abs(rANeg.Ry + 15) < 1e-4, `Expected RAy ≈ -15 (downward uplift reaction), got ${rANeg.Ry}`);
  assert.ok(Math.abs(rANeg.Ry - rAUp.Ry) < 1e-4);
  assert.ok(Math.abs(resNeg.extrema.minM - resUp.extrema.minM) < 1e-4);
});

test('Upward distributed load produces negative uplift reactions and hogging moment opposite to downward UDL', () => {
  const makeUdlBeam = (direction: 'up' | 'down'): StructuralModel => ({
    id: `test_udl_${direction}`,
    title: `UDL ${direction}`,
    course: 'Statika',
    structureType: 'beam',
    materialName: 'Steel',
    units: { force: 'kN', length: 'm' },
    problemText: 'Test',
    meshRefinement: 10,
    assumptions: [],
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: 8, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E: 200, A: 60, I: 15000, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'l1', type: 'distributed', memberId: 'm1', startRatio: 0, endRatio: 1, startMag: 12, endMag: 12, direction },
    ],
  });

  const resUp = solveStructure(makeUdlBeam('up'));
  const resDown = solveStructure(makeUdlBeam('down'));
  assert.equal(resUp.valid, true);
  assert.equal(resUp.equilibriumCheck.balanced, true);

  assert.ok(Math.abs(resUp.reactions[0].Ry + 48) < 1e-3, `Expected RAy=-48, got ${resUp.reactions[0].Ry}`);
  assert.ok(Math.abs(resUp.reactions[1].Ry + 48) < 1e-3, `Expected RBy=-48, got ${resUp.reactions[1].Ry}`);
  assert.ok(Math.abs(resUp.extrema.minM + resDown.extrema.maxM) < 1e-2, 'Upward UDL minM should mirror downward UDL maxM');
});

test('AI recognize deduplicates overlapping collinear spanning members and remaps distributed/point loads accurately', async () => {
  const { handleAiRecognize, setGeminiTransport } = await import('../../server/aiHandlers');
  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';
  let transportCalls = 0;

  setGeminiTransport(async () => {
    transportCalls += 1;
    return {
      text: JSON.stringify({
        isReadable: true,
        title: 'Balok Sederhana AB-BC dengan Beban Merata & Titik',
        structureType: 'beam',
        materialName: 'Baja BJ-37',
        extractedProblemText: 'Balok A-B-C bentang 8 m dengan sendi A, rol C, UDL 10 kN/m penuh, dan P = 20 kN di x = 6 m.',
        assumptions: ['Profil WF standar'],
        nodes: [
          { id: 'nA', label: 'A', x: 0, y: 0, support: 'pin' },
          { id: 'nB', label: 'B', x: 4, y: 0, support: 'none' },
          { id: 'nC', label: 'C', x: 8, y: 0, support: 'roller' },
        ],
        members: [
          // Redundant full-span bar AC overlapping sub-bars AB and BC
          { id: 'mAC', label: 'AC', startNodeId: 'nA', endNodeId: 'nC', memberType: 'beam' },
          { id: 'mAB', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', memberType: 'beam' },
          { id: 'mBC', label: 'BC', startNodeId: 'nB', endNodeId: 'nC', memberType: 'beam' },
        ],
        pointLoads: [
          { id: 'pl1', memberId: 'mAC', positionRatio: 0.75, magnitude: 20, angleDeg: 90, direction: 'down' },
        ],
        distributedLoads: [
          { id: 'dl1', memberId: 'mAC', startRatio: 0, endRatio: 1, startMag: 10, endMag: 10, direction: 'down' },
        ],
        momentLoads: [],
        nodalLoads: [],
      }),
    };
  });

  let statusCode = 0;
  let body: Record<string, unknown> = {};
  try {
    await handleAiRecognize(
      {
        method: 'POST',
        body: {
          problemText: 'Balok A-B-C bentang 8m, q=10 kN/m, P=20 kN di 6m',
          bypassCache: true,
        },
      },
      {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload as Record<string, unknown>;
        },
      }
    );
  } finally {
    setGeminiTransport(null);
  }

  assert.equal(statusCode, 200);
  assert.equal(transportCalls, 1, 'Clean beam model should solve in 1 fast pass');
  const outMembers = body.members as Array<{ id: string }>;
  assert.equal(outMembers.length, 2, 'Redundant overlapping spanning bar mAC must be removed');
  assert.ok(!outMembers.some((m) => m.id === 'mAC'));

  const outPoints = body.pointLoads as Array<{ memberId: string; positionRatio: number; magnitude: number }>;
  assert.equal(outPoints.length, 1);
  assert.equal(outPoints[0].memberId, 'mBC');
  assert.ok(Math.abs(outPoints[0].positionRatio - 0.5) < 1e-4, '0.75 on AC (8m) = 0.5 on BC (4m)');

  const outDists = body.distributedLoads as Array<{ memberId: string; startMag: number; endMag: number }>;
  assert.equal(outDists.length, 2, 'UDL across AC should remap cleanly across both sub-spans AB and BC');
});

test('AI chat rotates cleanly to backup GEMINI_API_KEYS when a key hits 429 rate limit', async () => {
  const { handleAiChat, setGeminiTransport } = await import('../../server/aiHandlers');
  const prevKeys = process.env.GEMINI_API_KEYS;
  process.env.GEMINI_API_KEYS = 'key_primary_limited, key_backup_healthy';

  const keysTried: string[] = [];
  setGeminiTransport(async ({ apiKey }) => {
    keysTried.push(apiKey || 'none');
    if (apiKey === 'key_primary_limited') {
      const err = new Error('RESOURCE_EXHAUSTED') as Error & { status?: number };
      err.status = 429;
      throw err;
    }
    return { text: 'Reaksi tumpuan berhasil dihitung dari kunci cadangan.' };
  });

  let statusCode = 0;
  let body: Record<string, unknown> = {};
  try {
    await handleAiChat(
      {
        method: 'POST',
        body: {
          message: 'Jelaskan reaksi A',
          modelSummary: 'Balok AB 6m',
          solverContext: 'RAy=15 kN',
        },
      },
      {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload as Record<string, unknown>;
        },
      }
    );
  } finally {
    setGeminiTransport(null);
    if (prevKeys === undefined) delete process.env.GEMINI_API_KEYS;
    else process.env.GEMINI_API_KEYS = prevKeys;
  }

  assert.equal(statusCode, 200);
  assert.ok(keysTried.includes('key_backup_healthy'));
  assert.ok(String(body.reply).includes('kunci cadangan'));
});

test('AI photo correction assistant updates misread pin support to fixed (jepit) cleanly', async () => {
  const { handleAiPhotoCorrect, setGeminiTransport } = await import('../../server/aiHandlers');
  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';

  setGeminiTransport(async () => ({
    text: JSON.stringify({
      isReadable: true,
      title: 'Balok Kantilever Jepit-Bebas AB',
      structureType: 'cantilever',
      materialName: 'Baja',
      extractedProblemText: 'Balok kantilever AB sepanjang 4 m, tumpuan jepit di A, beban terpusat 20 kN di ujung B.',
      assumptions: ['E = 200 GPa'],
      nodes: [
        { id: 'nA', label: 'A', x: 0, y: 0, support: 'fixed' },
        { id: 'nB', label: 'B', x: 4, y: 0, support: 'none' },
      ],
      members: [
        { id: 'mAB', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', memberType: 'beam' },
      ],
      pointLoads: [],
      distributedLoads: [],
      momentLoads: [],
      nodalLoads: [{ id: 'nl1', nodeId: 'nB', fx: 0, fy: -20, mz: 0, label: 'P = 20 kN' }],
      correctionSummary: 'Tumpuan di simpul A telah diubah dari sendi (pin) menjadi jepit (fixed).',
    }),
  }));

  let statusCode = 0;
  let body: Record<string, unknown> = {};
  try {
    await handleAiPhotoCorrect(
      {
        method: 'POST',
        body: {
          feedback: 'Tumpuan di titik A seharusnya jepit, bukan sendi',
          currentModel: {
            title: 'Balok AB',
            structureType: 'beam',
            nodes: [
              { id: 'nA', label: 'A', x: 0, y: 0, support: 'pin' },
              { id: 'nB', label: 'B', x: 4, y: 0, support: 'none' },
            ],
            members: [
              { id: 'mAB', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', E: 200, A: 50, I: 10000, h: 300, memberType: 'beam' },
            ],
            loads: [
              { id: 'nl1', type: 'nodal', nodeId: 'nB', fx: 0, fy: -20, mz: 0 },
            ],
          },
        },
      },
      {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload as Record<string, unknown>;
        },
      }
    );
  } finally {
    setGeminiTransport(null);
  }

  assert.equal(statusCode, 200);
  const outNodes = body.nodes as Array<{ id: string; support: string }>;
  assert.equal(outNodes.find((n) => n.id === 'nA')?.support, 'fixed');
  assert.equal(body.isTopologyIncomplete, false);
  assert.ok(String(body.correctionSummary).includes('jepit'));
});

test('Metode Cross & Slope Deflection match exact 2-span continuous beam moment -qL^2/8', async () => {
  const { computeIndeterminateMethods, computeMemberFixedEndMoments } = await import('./indeterminateMethods');
  const L = 6;
  const q = 12; // kN/m -> exact center support moment = -qL^2/8 = -54 kNm
  const model: StructuralModel = {
    id: 'test_cross_2span',
    title: 'Balok Menerus 2 Bentang',
    course: 'Analisis Struktur II',
    structureType: 'continuous_beam',
    problemText: 'Balok menerus A-B-C, masing-masing 6 m, q=12 kN/m',
    materialName: 'Baja',
    units: { force: 'kN', length: 'm' },
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'pin' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'roller' },
      { id: 'C', label: 'C', x: 2 * L, y: 0, support: 'roller' },
    ],
    members: [
      { id: 'mAB', label: 'AB', startNodeId: 'A', endNodeId: 'B', E: 200, A: 60, I: 15000, h: 300, memberType: 'beam' },
      { id: 'mBC', label: 'BC', startNodeId: 'B', endNodeId: 'C', E: 200, A: 60, I: 15000, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'd1', type: 'distributed', memberId: 'mAB', startRatio: 0, endRatio: 1, startMag: q, endMag: q, direction: 'down' },
      { id: 'd2', type: 'distributed', memberId: 'mBC', startRatio: 0, endRatio: 1, startMag: q, endMag: q, direction: 'down' },
    ],
    meshRefinement: 12,
    assumptions: ['EI konstan'],
  };

  // Verify Gauss-Legendre FEM exactness = ±qL^2/12 = ±36 kNm
  const femAB = computeMemberFixedEndMoments(model.members[0], model.nodes[0], model.nodes[1], model);
  assert.ok(Math.abs(femAB.femStart - 36) < 1e-6, `Expected FEM_AB = +36, got ${femAB.femStart}`);
  assert.ok(Math.abs(femAB.femEnd + 36) < 1e-6, `Expected FEM_BA = -36, got ${femAB.femEnd}`);

  const solved = solveStructure(model);
  assert.equal(solved.valid, true);
  const ind = computeIndeterminateMethods(model, solved);
  assert.equal(ind.applicable, true);
  assert.equal(ind.converged, true);
  assert.ok(ind.maxCrossVsSlopeDiffKNm < 0.05, `Cross vs Slope Deflection diff too large: ${ind.maxCrossVsSlopeDiffKNm}`);

  const mBA = ind.members[0].finalCrossEnd;
  const mBC = ind.members[1].finalCrossStart;
  assert.ok(Math.abs(Math.abs(mBA) - 54) < 0.1, `Expected |M_BA| = 54 kNm, got ${mBA}`);
  assert.ok(Math.abs(mBA + mBC) < 0.05, `Joint B must be in moment equilibrium, sum=${mBA + mBC}`);
});

test('Gauss-Legendre FEM matches exact midspan point load PL/8', async () => {
  const { computeMemberFixedEndMoments } = await import('./indeterminateMethods');
  const L = 8;
  const P = 20; // exact FEM = PL/8 = 20 kNm
  const model: StructuralModel = {
    id: 'test_fem_pt',
    title: 'Jepit-Jepit',
    course: 'Analisis Struktur',
    structureType: 'beam',
    problemText: '',
    materialName: 'Baja',
    units: { force: 'kN', length: 'm' },
    nodes: [
      { id: 'A', label: 'A', x: 0, y: 0, support: 'fixed' },
      { id: 'B', label: 'B', x: L, y: 0, support: 'fixed' },
    ],
    members: [
      { id: 'm1', label: 'AB', startNodeId: 'A', endNodeId: 'B', E: 200, A: 60, I: 10000, h: 300, memberType: 'beam' },
    ],
    loads: [
      { id: 'p1', type: 'point', memberId: 'm1', positionRatio: 0.5, magnitude: P, angleDeg: 90 },
    ],
    meshRefinement: 10,
    assumptions: [],
  };
  const fem = computeMemberFixedEndMoments(model.members[0], model.nodes[0], model.nodes[1], model);
  assert.ok(Math.abs(fem.femStart - 20) < 1e-6);
  assert.ok(Math.abs(fem.femEnd + 20) < 1e-6);
});

test('Word math converter strips raw LaTeX tokens into clean Unicode equations', async () => {
  const { latexToReadableWordMath } = await import('../reports/docxGenerator');
  const out = latexToReadableWordMath('\\sum M_A = 0 \\implies R_B = \\frac{qL^2}{2L} \\cdot \\sigma');
  assert.ok(!out.includes('\\frac'), 'Should not leave raw \\frac');
  assert.ok(!out.includes('\\implies'), 'Should not leave raw \\implies');
  assert.ok(out.includes('∑') && out.includes('⇒') && out.includes('σ') && out.includes('²'));
});

test('AI recognize rejects unsupported MIME types safely with HTTP 400', async () => {
  const { handleAiRecognize } = await import('../../server/aiHandlers');
  let statusCode = 0;
  let body: Record<string, unknown> = {};
  await handleAiRecognize(
    {
      method: 'POST',
      body: {
        imageBase64: 'YWJj',
        mimeType: 'text/html',
      },
    },
    {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload as Record<string, unknown>;
      },
    }
  );
  assert.equal(statusCode, 400);
  assert.ok(String(body.error).includes('Format file tidak didukung'));
});

test('taskAnalyzer answers all 5 gable portal sub-questions with WF profiles, P-Delta, and 1.2DL+1.6LL+0.8W', async () => {
  const {
    analyzeRequestedTasks,
    evaluateProblemLoadCombination,
    extractSteelWfProfiles,
  } = await import('./taskAnalyzer');

  const wfList = extractSteelWfProfiles('WF 250.100.6.9 dan WF 200.100.5.5');
  assert.equal(wfList.length, 2);
  assert.equal(wfList[0].ixCm4, 3340);
  assert.equal(wfList[1].ixCm4, 1840);

  const gable: StructuralModel = {
    id: 'test_gable_exam',
    title: 'Portal Ruang 2D Kombinasi Beban',
    course: 'Analisis Struktur',
    structureType: 'frame',
    problemText: 'Diberikan struktur portal 2D.',
    materialName: 'Baja BJ-37',
    units: { force: 'kN', length: 'm' },
    nodes: [
      { id: 'nA0', label: 'A0', x: 0, y: 0, support: 'pin' },
      { id: 'nB0', label: 'B0', x: 5, y: 0, support: 'roller' },
      { id: 'nC0', label: 'C0', x: 10, y: 0, support: 'roller' },
      { id: 'nA', label: 'A', x: 0, y: 3.5, support: 'none' },
      { id: 'nB', label: 'B', x: 5, y: 3.5, support: 'none' },
      { id: 'nC', label: 'C', x: 10, y: 3.5, support: 'none' },
      { id: 'nD', label: 'D', x: 0, y: 7, support: 'none' },
      { id: 'nE', label: 'E', x: 5, y: 8.5, support: 'none' },
      { id: 'nF', label: 'F', x: 10, y: 7, support: 'none' },
    ],
    members: [
      { id: 'mAA0', label: 'A0A', startNodeId: 'nA0', endNodeId: 'nA', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mBB0', label: 'B0B', startNodeId: 'nB0', endNodeId: 'nB', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mCC0', label: 'C0C', startNodeId: 'nC0', endNodeId: 'nC', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mAB', label: 'AB', startNodeId: 'nA', endNodeId: 'nB', E: 200, A: 27.16, I: 1840, h: 200, memberType: 'beam' },
      { id: 'mBC', label: 'BC', startNodeId: 'nB', endNodeId: 'nC', E: 200, A: 27.16, I: 1840, h: 200, memberType: 'beam' },
      { id: 'mAD', label: 'AD', startNodeId: 'nA', endNodeId: 'nD', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mBE', label: 'BE', startNodeId: 'nB', endNodeId: 'nE', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mCF', label: 'CF', startNodeId: 'nC', endNodeId: 'nF', E: 200, A: 32.5, I: 3340, h: 250, memberType: 'column' },
      { id: 'mDE', label: 'DE', startNodeId: 'nD', endNodeId: 'nE', E: 200, A: 27.16, I: 1840, h: 200, memberType: 'beam' },
      { id: 'mEF', label: 'EF', startNodeId: 'nE', endNodeId: 'nF', E: 200, A: 27.16, I: 1840, h: 200, memberType: 'beam' },
    ],
    loads: [
      { id: 'dDE', type: 'distributed', memberId: 'mDE', startRatio: 0, endRatio: 1, startMag: 25, endMag: 25, direction: 'local_perp' },
      { id: 'dEF', type: 'distributed', memberId: 'mEF', startRatio: 0, endRatio: 1, startMag: 15, endMag: 15, direction: 'local_perp' },
      { id: 'pE', type: 'nodal', nodeId: 'nE', fx: 0, fy: -80, mz: 0 },
      { id: 'hD', type: 'nodal', nodeId: 'nD', fx: 40, fy: 0, mz: 0 },
      { id: 'hA', type: 'nodal', nodeId: 'nA', fx: 30, fy: 0, mz: 0 },
    ],
    meshRefinement: 6,
    assumptions: ['Baja BJ-37, E = 200 GPa'],
    materialNotes: ['Baja: BJ-37 (Fy = 240 MPa, E = 200 GPa)'],
    extraNotes: ['DL = 15 kN/m', 'LL = 5 kN/m', 'W = 1,0 kN/m (+X)'],
    loadCombinationFormula: '1,2 DL + 1,6 LL + 0,8 W',
    requestedTasks: [
      { id: 't1', number: '1', question: 'Tentukan reaksi perletakan pada tumpuan A0, B0 dan C0!', weightPercent: 15 },
      { id: 't2', number: '2', question: 'Gambarkan diagram gaya geser (V) dan momen lentur (M) untuk seluruh elemen struktur!', weightPercent: 20 },
      { id: 't3', number: '3', question: 'Hitung gaya batang pada elemen kritis (DE, EF, AB, BC) dengan metode matriks kekakuan!', weightPercent: 25 },
      { id: 't4', number: '4', question: 'Jika penampang menggunakan WF 250.100.6.9 dan WF 200.100.5.5, tentukan lendutan maksimum pada balok atap (EF)!', weightPercent: 15 },
      { id: 't5', number: '5', question: 'Cek kestabilan struktur terhadap efek P-Δ pada kolom pada titik kena pembebanan vertikal P!', weightPercent: 10 },
    ],
  };

  const combo = evaluateProblemLoadCombination(gable);
  assert.ok(combo !== null);
  assert.ok(Math.abs(combo.qu - 26.8) < 1e-4, `Expected 1.2*15+1.6*5+0.8*1 = 26.8, got ${combo.qu}`);

  const solved = solveStructure(gable);
  assert.equal(solved.valid, true);
  const answers = analyzeRequestedTasks(gable, solved);
  assert.equal(answers.length, 5);
  assert.equal(answers[0].category, 'reaction');
  assert.equal(answers[1].category, 'diagram');
  assert.equal(answers[2].category, 'member_force');
  assert.ok(answers[2].highlightMembers.includes('EF'));
  assert.equal(answers[3].category, 'deflection');
  assert.equal(answers[3].recommendedDiagramMode, 'DEFORM');
  assert.ok(answers[3].summaryAnswer.includes('EF'));
  assert.equal(answers[4].category, 'p_delta');
  assert.ok(answers[4].metrics.some((m) => m.label.includes('Q')));
  assert.ok(answers[4].highlightMembers.length >= 1);
});

test('handleAiAnswerTasks validates missing deterministicAnswers with HTTP 400', async () => {
  const { handleAiAnswerTasks } = await import('../../server/aiHandlers');
  let statusCode = 0;
  let body: Record<string, unknown> = {};
  await handleAiAnswerTasks(
    { method: 'POST', body: { deterministicAnswers: [] } },
    {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload as Record<string, unknown>;
      },
    }
  );
  assert.equal(statusCode, 400);
  assert.ok(String(body.error).length > 5);
});


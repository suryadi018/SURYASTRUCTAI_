import type { AnalysisResult, StructuralModel } from '../engine/types';
import { getDistributedArrowVector, resolvePointLoadVector } from '../engine/loadVectors';

export type DiagramKind = 'FBD' | 'N' | 'Q' | 'M' | 'DEFORM' | 'MESH' | 'STRESS';

function getBoundingBox(model: StructuralModel) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of model.nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, maxX: 6, minY: 0, maxY: 0 };
  }
  return { minX, maxX, minY, maxY };
}

function stressColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (t < 0.25) return '#2563EB';
  if (t < 0.5) return '#06B6D4';
  if (t < 0.75) return '#F59E0B';
  return '#DC2626';
}

/**
 * Generates clean, high-resolution publication-grade PNG data URL for any diagram
 * on crisp white paper for Word (.docx) & PDF reports.
 */
export async function renderReportDiagramPng(
  model: StructuralModel,
  result: AnalysisResult,
  kind: DiagramKind,
  width = 1400,
  height = 560
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Crisp academic paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Subtle border frame
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  const bbox = getBoundingBox(model);
  const spanX = Math.max(1, bbox.maxX - bbox.minX);
  const spanY = Math.max(0.1, bbox.maxY - bbox.minY);
  const isPureHorizontalBeam = spanY < 0.2;
  const isTall = !isPureHorizontalBeam && spanY > spanX * 0.9;
  const isDense = model.members.length > 8 || model.nodes.length > 10;

  const padL = isDense ? 145 : 110;
  const padR = isDense ? 155 : 115;
  const padT = isPureHorizontalBeam ? 90 : isTall ? 116 : 112;
  const padB = isPureHorizontalBeam ? 95 : isTall ? 116 : 110;
  const drawW = width - padL - padR;
  const drawH = height - padT - padB;

  const scaleX = drawW / spanX;
  const scaleY = isPureHorizontalBeam ? scaleX : Math.min(scaleX, drawH / spanY);
  const scale = isPureHorizontalBeam ? scaleX : Math.min(scaleX, scaleY);

  const midDataX = (bbox.minX + bbox.maxX) / 2;
  const midDataY = (bbox.minY + bbox.maxY) / 2;
  const originScreenX = width / 2 - midDataX * scale;
  const originScreenY = isPureHorizontalBeam
    ? height * 0.48
    : padT + drawH / 2 + midDataY * scale;

  const toX = (x: number) => originScreenX + x * scale;
  const toY = (y: number) => originScreenY - y * scale;

  // Dynamic coordinate grid (prevents overlapping labels on wide/scaled spans)
  const rawMinStep = 65 / Math.max(1, scale);
  const niceSteps = [0.5, 1, 2, 5, 10, 20, 50, 100];
  const gridStep = niceSteps.find((s) => s >= rawMinStep) ?? Math.ceil(rawMinStep / 10) * 10;
  const firstGridX = Math.ceil((bbox.minX - 1e-6) / gridStep) * gridStep;

  ctx.strokeStyle = '#F1F5F9';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#94A3B8';
  ctx.font = '11px monospace';
  ctx.textAlign = 'center';
  for (let gx = firstGridX; gx <= bbox.maxX + 1e-6; gx += gridStep) {
    const sx = toX(gx);
    ctx.beginPath();
    ctx.moveTo(sx, padT - 20);
    ctx.lineTo(sx, height - padB + 18);
    ctx.stroke();
    ctx.fillText(`${Number(gx.toFixed(1))} m`, sx, height - padB + 34);
  }

  // Title header
  const titles: Record<DiagramKind, string> = {
    FBD: 'FREE BODY DIAGRAM (FBD) & REAKSI TUMPUAN',
    N: 'NORMAL FORCE DIAGRAM (N) [kN]',
    Q: 'SHEAR FORCE DIAGRAM (Q) [kN]',
    M: 'BENDING MOMENT DIAGRAM (M) [kNm]',
    DEFORM: 'DEFORMATION DIAGRAM (LENDUTAN STRUKTUR)',
    MESH: 'FINITE ELEMENT MESH (NODE & ELEMEN)',
    STRESS: 'VON MISES / COMBINED BENDING STRESS CONTOUR [MPa]',
  };

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px "Times New Roman", serif';
  ctx.textAlign = 'left';
  ctx.fillText(titles[kind], 34, 46);

  const shortHeaderTitle =
    model.title.length > 44 ? `${model.title.slice(0, 42)}…` : model.title;
  ctx.fillStyle = '#475569';
  ctx.font = '13px "Times New Roman", serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${shortHeaderTitle} | Satuan: ${model.units.force}, ${model.units.length}`, width - 34, 46);

  // Determine diagram max value for scaling diagram offsets
  let maxDiagramAmp = 0;
  for (const md of result.memberDiagrams) {
    for (const s of md.samples) {
      if (kind === 'N') maxDiagramAmp = Math.max(maxDiagramAmp, Math.abs(s.N));
      if (kind === 'Q') maxDiagramAmp = Math.max(maxDiagramAmp, Math.abs(s.Q));
      if (kind === 'M') maxDiagramAmp = Math.max(maxDiagramAmp, Math.abs(s.M));
      if (kind === 'DEFORM') maxDiagramAmp = Math.max(maxDiagramAmp, Math.hypot(s.dx, s.dy));
    }
  }
  const safeMaxAmp = Math.max(kind === 'DEFORM' ? 1e-6 : 0.01, maxDiagramAmp);
  const ampPx = isPureHorizontalBeam
    ? 125
    : isDense
      ? Math.min(15, Math.max(7, scale * 0.28))
      : 62;
  const isTruss = model.structureType === 'truss';
  const allZeroTrussPanel =
    (kind === 'Q' && maxDiagramAmp < 0.02) || (kind === 'M' && maxDiagramAmp < 0.02);
  const isColorTrussN = kind === 'N' && isTruss;

  // Draw diagram fill/curve for N, Q, M
  if (kind === 'N' || kind === 'Q' || kind === 'M') {
    const placedLabels: Array<{ x: number; y: number }> = [];

    for (const md of result.memberDiagrams) {
      if (md.samples.length === 0) continue;
      const dx = md.x2 - md.x1;
      const dy = md.y2 - md.y1;
      const L = Math.hypot(dx, dy) || 1;
      const mathSignDir = kind === 'M' ? -1 : 1;
      const nx = (-dy / L) * mathSignDir;
      const ny = -(dx / L) * mathSignDir;

      const getVal = (s: (typeof md.samples)[0]) => (kind === 'N' ? s.N : kind === 'Q' ? s.Q : s.M);
      const midS = md.samples[Math.floor(md.samples.length / 2)];
      const midAxial = midS.N;
      const axialHex = midAxial > 0.05 ? '#DC2626' : midAxial < -0.05 ? '#2563EB' : '#64748B';

      if (isColorTrussN && isDense) {
        const axialRatio = Math.min(1, Math.abs(midAxial) / Math.max(0.01, safeMaxAmp));
        ctx.beginPath();
        ctx.moveTo(toX(md.x1), toY(md.y1));
        ctx.lineTo(toX(md.x2), toY(md.y2));
        ctx.strokeStyle = axialHex;
        ctx.lineWidth = 3.5 + axialRatio * 3.5;
        ctx.lineCap = 'round';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(toX(md.x1), toY(md.y1));
        for (const s of md.samples) {
          const val = getVal(s);
          const offset = (val / safeMaxAmp) * ampPx;
          ctx.lineTo(toX(s.x) + nx * offset, toY(s.y) + ny * offset);
        }
        ctx.lineTo(toX(md.x2), toY(md.y2));
        ctx.closePath();

        ctx.fillStyle = isColorTrussN
          ? midAxial > 0.05
            ? 'rgba(220, 38, 38, 0.22)'
            : midAxial < -0.05
              ? 'rgba(37, 99, 235, 0.22)'
              : 'rgba(100, 116, 139, 0.14)'
          : kind === 'N'
            ? 'rgba(14, 165, 233, 0.22)'
            : kind === 'Q'
              ? 'rgba(37, 99, 235, 0.22)'
              : 'rgba(220, 38, 38, 0.20)';
        ctx.fill();

        ctx.beginPath();
        md.samples.forEach((s, idx) => {
          const val = getVal(s);
          const offset = (val / safeMaxAmp) * ampPx;
          const px = toX(s.x) + nx * offset;
          const py = toY(s.y) + ny * offset;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = isColorTrussN
          ? axialHex
          : kind === 'N'
            ? '#0284C7'
            : kind === 'Q'
              ? '#1D4ED8'
              : '#DC2626';
        ctx.lineWidth = isDense ? 2.4 : 3;
        ctx.stroke();
      }

      let extremeS = md.samples[0];
      for (const s of md.samples) {
        if (Math.abs(getVal(s)) > Math.abs(getVal(extremeS))) extremeS = s;
      }
      const allZero = Math.abs(getVal(extremeS)) < 1e-3 && Math.abs(getVal(md.samples[0])) < 1e-3;
      const memberPxLen = Math.hypot(toX(md.x2) - toX(md.x1), toY(md.y2) - toY(md.y1));

      const endpoints = isDense
        ? allZero || (allZeroTrussPanel && Math.abs(getVal(extremeS)) < 1e-2)
          ? []
          : [midS]
        : [md.samples[0], extremeS, md.samples[md.samples.length - 1]];

      ctx.font = isDense ? 'bold 11px monospace' : 'bold 13px monospace';
      ctx.textAlign = 'center';
      for (const pt of endpoints) {
        const val = getVal(pt);
        if (!isDense && Math.abs(val) < 1e-3 && pt === extremeS) continue;
        if (isDense && memberPxLen < 32) continue;
        const offset = isColorTrussN && isDense ? 0 : (val / safeMaxAmp) * ampPx;
        const px = toX(pt.x) + nx * offset;
        const py = toY(pt.y) + ny * offset;
        const labelSign = val >= 0 ? 1 : -1;
        const lx = isColorTrussN && isDense ? px : px + nx * labelSign * (isDense ? 13 : 16);
        const ly =
          isColorTrussN && isDense
            ? py + 4
            : py + ny * labelSign * (isDense ? 13 : 16) + (Math.abs(ny) < 0.2 ? 4 : ny * labelSign > 0 ? 6 : -2);

        if (isDense) {
          const tooClose = placedLabels.some((p) => Math.hypot(p.x - lx, p.y - ly) < 38);
          if (tooClose) continue;
          placedLabels.push({ x: lx, y: ly });
        }

        const txt = isColorTrussN && val > 0.05 ? `+${val.toFixed(isDense ? 1 : 2)}` : val.toFixed(isDense ? 1 : 2);
        if (isColorTrussN || isDense) {
          const tw = ctx.measureText(txt).width + 10;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fillRect(lx - tw / 2, ly - 12, tw, 16);
          ctx.strokeStyle = isColorTrussN ? axialHex : '#CBD5E1';
          ctx.lineWidth = 1;
          ctx.strokeRect(lx - tw / 2, ly - 12, tw, 16);
          ctx.fillStyle = isColorTrussN ? axialHex : '#0F172A';
        } else {
          ctx.fillStyle = '#0F172A';
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillText(txt, lx, ly);
      }
    }

    if (isColorTrussN) {
      const lx = width - 350;
      const ly = height - 46;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(lx, ly, 316, 28);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ly, 316, 28);

      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(lx + 12, ly + 8, 12, 12);
      ctx.fillText('Tarik (+)', lx + 28, ly + 18);

      ctx.fillStyle = '#2563EB';
      ctx.fillRect(lx + 114, ly + 8, 12, 12);
      ctx.fillText('Tekan (-)', lx + 130, ly + 18);

      ctx.fillStyle = '#64748B';
      ctx.fillRect(lx + 216, ly + 8, 12, 12);
      ctx.fillText('Nol (0)', lx + 232, ly + 18);
    }

    if (allZeroTrussPanel) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.94)';
      ctx.fillRect(width / 2 - 260, height / 2 - 28, 520, 56);
      ctx.strokeStyle = '#0EA5E9';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(width / 2 - 260, height / 2 - 28, 520, 56);
      ctx.fillStyle = '#0369A1';
      ctx.font = 'bold 15px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        kind === 'Q' ? 'Q = 0.00 kN (Gaya Geser Nol)' : 'M = 0.00 kNm (Momen Lentur Nol)',
        width / 2,
        height / 2 - 4
      );
      ctx.fillStyle = '#475569';
      ctx.font = '12px sans-serif';
      ctx.fillText('Rangka batang sendi ideal memikul gaya aksial murni (lihat Diagram N)', width / 2, height / 2 + 16);
    }
  }

  // Draw Stress Contour or FEM Mesh or Structural Members
  if (kind === 'STRESS') {
    const maxS = Math.max(0.01, result.extrema.maxStressMPa);
    for (const el of result.femElements) {
      ctx.beginPath();
      ctx.moveTo(toX(el.x1), toY(el.y1));
      ctx.lineTo(toX(el.x2), toY(el.y2));
      ctx.strokeStyle = stressColor(el.maxStressMPa / maxS);
      ctx.lineWidth = isDense ? 7 : 10;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    const lx = width - 270;
    const ly = height - 46;
    const grad = ctx.createLinearGradient(lx, 0, lx + 200, 0);
    grad.addColorStop(0, '#2563EB');
    grad.addColorStop(0.35, '#06B6D4');
    grad.addColorStop(0.7, '#F59E0B');
    grad.addColorStop(1, '#DC2626');
    ctx.fillStyle = grad;
    ctx.fillRect(lx, ly, 200, 12);
    ctx.fillStyle = '#0F172A';
    ctx.font = '12px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('0 MPa', lx, ly - 5);
    ctx.textAlign = 'right';
    ctx.fillText(`${maxS.toFixed(2)} MPa`, lx + 200, ly - 5);
  } else if (!(isColorTrussN && isDense)) {
    for (const m of model.members) {
      const n1 = model.nodes.find((n) => n.id === m.startNodeId);
      const n2 = model.nodes.find((n) => n.id === m.endNodeId);
      if (!n1 || !n2) continue;
      ctx.beginPath();
      ctx.moveTo(toX(n1.x), toY(n1.y));
      ctx.lineTo(toX(n2.x), toY(n2.y));
      ctx.strokeStyle = kind === 'DEFORM' ? '#94A3B8' : allZeroTrussPanel ? '#94A3B8' : '#0F172A';
      if (kind === 'DEFORM') ctx.setLineDash([7, 5]);
      else ctx.setLineDash([]);
      ctx.lineWidth = kind === 'DEFORM' ? 2.2 : isDense ? 3.5 : 5;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Draw Deformed shape
  if (kind === 'DEFORM') {
    const defScale = safeMaxAmp > 1e-9 ? (isDense ? 52 : 85) / safeMaxAmp : 1;
    for (const md of result.memberDiagrams) {
      ctx.beginPath();
      md.samples.forEach((s, idx) => {
        const px = toX(s.x) + s.dx * defScale;
        const py = toY(s.y) - s.dy * defScale;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = isDense ? 3 : 4;
      ctx.stroke();
    }
    ctx.fillStyle = '#0284C7';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      `Defleksi Maksimum: ${result.extrema.maxDeflectionMM.toFixed(3)} mm`,
      34,
      height - 32
    );
  }

  // Draw FEM Mesh nodes & element numbers
  if (kind === 'MESH') {
    const placedMeshLabels: Array<{ x: number; y: number }> = [];
    for (const el of result.femElements) {
      const mx = (toX(el.x1) + toX(el.x2)) / 2;
      const my = (toY(el.y1) + toY(el.y2)) / 2;
      if (isDense) {
        const lenPx = Math.hypot(toX(el.x2) - toX(el.x1), toY(el.y2) - toY(el.y1));
        if (lenPx < 28 || placedMeshLabels.some((p) => Math.hypot(p.x - mx, p.y - my) < 26)) {
          continue;
        }
        placedMeshLabels.push({ x: mx, y: my });
      }
      ctx.fillStyle = '#1D4ED8';
      ctx.font = isDense ? 'bold 10px monospace' : 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`E${el.elementNumber}`, mx, my - 8);
    }
    for (let i = 0; i < result.femNodes.length; i++) {
      const fn = result.femNodes[i];
      ctx.beginPath();
      ctx.arc(toX(fn.x), toY(fn.y), fn.isOriginalNode ? (isDense ? 4.5 : 6) : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = fn.isOriginalNode ? '#0F172A' : '#0284C7';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // Draw Supports & Node Labels
  const triSize = isDense ? 9 : 12;
  const rollerR = isDense ? 6.5 : 9;
  const placedNodeLabels: Array<{ x: number; y: number }> = [];
  for (const n of model.nodes) {
    const sx = toX(n.x);
    const sy = toY(n.y);

    ctx.fillStyle = '#0F172A';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2;

    if (n.support === 'pin') {
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - triSize, sy + triSize * 1.6);
      ctx.lineTo(sx + triSize, sy + triSize * 1.6);
      ctx.closePath();
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.stroke();
    } else if (n.support === 'roller' || n.support === 'roller_x') {
      ctx.beginPath();
      ctx.arc(sx, sy + rollerR, rollerR, 0, Math.PI * 2);
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx - triSize * 1.1, sy + rollerR * 2.2);
      ctx.lineTo(sx + triSize * 1.1, sy + rollerR * 2.2);
      ctx.stroke();
    } else if (n.support === 'fixed') {
      ctx.fillStyle = '#334155';
      ctx.fillRect(sx - 5, sy - 18, 10, 36);
    }

    if (isDense) {
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const hasTopVerticalLoad = model.loads.some(
      (l) => l.type === 'nodal' && l.nodeId === n.id && l.fy < -1e-3
    );
    const hasRightLoad = model.loads.some(
      (l) => l.type === 'nodal' && l.nodeId === n.id && l.fx > 1e-3
    );
    const neighborXs: number[] = [];
    for (const m of model.members) {
      if (m.startNodeId === n.id) {
        const nb = model.nodes.find((nn) => nn.id === m.endNodeId);
        if (nb) neighborXs.push(nb.x);
      } else if (m.endNodeId === n.id) {
        const nb = model.nodes.find((nn) => nn.id === m.startNodeId);
        if (nb) neighborXs.push(nb.x);
      }
    }
    const avgNbX =
      neighborXs.length > 0 ? neighborXs.reduce((a, b) => a + b, 0) / neighborXs.length : n.x;

    let align: CanvasTextAlign = 'center';
    let lx = sx;
    let ly = sy - 14;
    if (isDense) {
      if (hasTopVerticalLoad || hasRightLoad || n.x < avgNbX - 0.08) {
        align = 'right';
        lx = sx - 8;
        ly = sy + 4;
      } else if (n.x > avgNbX + 0.08) {
        align = 'left';
        lx = sx + 8;
        ly = sy + 4;
      } else {
        align = 'center';
        lx = sx;
        ly = sy - 8;
      }
    } else if (hasTopVerticalLoad) {
      align = 'right';
      lx = sx - 9;
      ly = sy + 4;
    }

    const shortLabel =
      isDense && n.label.length > 5
        ? n.label
            .replace(/_left$/i, '1')
            .replace(/_right$/i, '2')
            .replace(/_supp$/i, '')
        : n.label;
    const canDraw =
      !isDense ||
      !placedNodeLabels.some((p) => Math.abs(p.x - lx) < 24 && Math.abs(p.y - ly) < 13);
    if (canDraw) {
      if (isDense) placedNodeLabels.push({ x: lx, y: ly });
      ctx.fillStyle = '#0F172A';
      ctx.font = isDense ? 'bold 10px sans-serif' : 'bold 14px sans-serif';
      ctx.textAlign = align;
      ctx.fillText(shortLabel, lx, ly);
    }
  }

  // Draw Loads & Reactions on FBD
  if (kind === 'FBD') {
    const sortedReactions = [...result.reactions].sort((a, b) => a.x - b.x);
    sortedReactions.forEach((r, rIdx) => {
      const sx = toX(r.x);
      const sy = toY(r.y);
      const tightSupports =
        isDense ||
        sortedReactions.some(
          (other, oi) =>
            oi !== rIdx &&
            Math.abs(other.y - r.y) < 0.5 &&
            Math.abs(toX(other.x) - sx) < 105
        );
      const ryOffset = tightSupports && rIdx % 2 === 1 ? 18 : 0;
      const rxCollidesLeft = sortedReactions.some(
        (other, oi) =>
          oi !== rIdx &&
          Math.abs(other.y - r.y) < 0.5 &&
          toX(other.x) < sx &&
          sx - toX(other.x) < 100
      );
      const shortRLabel = r.label.length > 4 ? r.label.replace(/_supp$/i, '') : r.label;
      if (Math.abs(r.Ry) > 1e-3) {
        ctx.strokeStyle = '#059669';
        ctx.fillStyle = '#059669';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        if (r.Ry >= 0) {
          ctx.moveTo(sx, sy + 46 + ryOffset);
          ctx.lineTo(sx, sy + 20);
        } else {
          ctx.moveTo(sx, sy + 20);
          ctx.lineTo(sx, sy + 46 + ryOffset);
        }
        ctx.stroke();
        ctx.beginPath();
        if (r.Ry >= 0) {
          ctx.moveTo(sx, sy + 20);
          ctx.lineTo(sx - 5, sy + 29);
          ctx.lineTo(sx + 5, sy + 29);
        } else {
          ctx.moveTo(sx, sy + 46 + ryOffset);
          ctx.lineTo(sx - 5, sy + 37 + ryOffset);
          ctx.lineTo(sx + 5, sy + 37 + ryOffset);
        }
        ctx.closePath();
        ctx.fill();
        ctx.font = tightSupports ? 'bold 10px monospace' : 'bold 12px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          tightSupports
            ? `R${shortRLabel}y=${r.Ry.toFixed(1)}`
            : `R${shortRLabel}y=${r.Ry.toFixed(1)} kN`,
          sx,
          sy + 61 + ryOffset
        );
      }
      if (Math.abs(r.Rx) > 1e-3) {
        ctx.strokeStyle = '#059669';
        ctx.fillStyle = '#059669';
        ctx.lineWidth = 2.5;
        const dir = r.Rx >= 0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(sx - dir * 34, sy);
        ctx.lineTo(sx - dir * 8, sy);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - dir * 8, sy);
        ctx.lineTo(sx - dir * 16, sy - 4);
        ctx.lineTo(sx - dir * 16, sy + 4);
        ctx.closePath();
        ctx.fill();
        ctx.font = tightSupports ? 'bold 10px monospace' : 'bold 12px monospace';
        ctx.textAlign = dir >= 0 ? 'right' : 'left';
        ctx.fillText(
          `R${shortRLabel}x=${r.Rx.toFixed(1)}`,
          dir >= 0 ? sx - 38 : sx + 38,
          rxCollidesLeft && dir >= 0 ? sy - 10 : sy + 4
        );
      }
      if (Math.abs(r.Mz) > 1e-3) {
        const rArc = 14;
        const isCw = r.Mz < 0;
        const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
        const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
        ctx.strokeStyle = '#059669';
        ctx.fillStyle = '#059669';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, rArc, aStart, aEnd, !isCw);
        ctx.stroke();
        const xE = sx + Math.cos(aEnd) * rArc;
        const yE = sy + Math.sin(aEnd) * rArc;
        const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
        const tx = Math.cos(tang);
        const ty = Math.sin(tang);
        ctx.beginPath();
        ctx.moveTo(xE, yE);
        ctx.lineTo(xE - tx * 7 - ty * 3.5, yE - ty * 7 + tx * 3.5);
        ctx.lineTo(xE - tx * 7 + ty * 3.5, yE - ty * 7 - tx * 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#059669';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`M${shortRLabel}=${r.Mz.toFixed(1)} kNm`, sx, sy + 78 + ryOffset);
      }
    });

    let nodalVertIdx = 0;
    for (const l of model.loads) {
      if (l.type === 'point') {
        if (Math.abs(l.magnitude) < 1e-4) continue;
        const m = model.members.find((mm) => mm.id === l.memberId);
        if (!m) continue;
        const n1 = model.nodes.find((n) => n.id === m.startNodeId);
        const n2 = model.nodes.find((n) => n.id === m.endNodeId);
        if (!n1 || !n2) continue;
        const px = toX(n1.x + l.positionRatio * (n2.x - n1.x));
        const py = toY(n1.y + l.positionRatio * (n2.y - n1.y));
        const { ux: mathUx, uy: mathUy } = resolvePointLoadVector(l.magnitude, l.angleDeg ?? 90);
        const ux = mathUx;
        const uy = -mathUy;
        const sxStart = px - ux * 46;
        const syStart = py - uy * 46;
        const sxEnd = px - ux * 6;
        const syEnd = py - uy * 6;
        ctx.strokeStyle = '#DC2626';
        ctx.fillStyle = '#DC2626';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(sxStart, syStart);
        ctx.lineTo(sxEnd, syEnd);
        ctx.stroke();
        const perpX = -uy;
        const perpY = ux;
        ctx.beginPath();
        ctx.moveTo(sxEnd, syEnd);
        ctx.lineTo(sxEnd - ux * 9 + perpX * 4.5, syEnd - uy * 9 + perpY * 4.5);
        ctx.lineTo(sxEnd - ux * 9 - perpX * 4.5, syEnd - uy * 9 - perpY * 4.5);
        ctx.closePath();
        ctx.fill();
        const textAnchor = Math.abs(ux) > 0.45 ? (ux > 0 ? 'right' : 'left') : 'center';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = textAnchor;
        ctx.fillText(
          `P=${Math.abs(l.magnitude)} kN`,
          sxStart - ux * 8,
          syStart - uy * 8 + (Math.abs(uy) < 0.35 ? 4 : uy > 0 ? -4 : 14)
        );
      } else if (l.type === 'nodal') {
        if (Math.abs(l.fx) <= 1e-3 && Math.abs(l.fy) <= 1e-3 && Math.abs(l.mz) <= 1e-3) continue;
        const nd = model.nodes.find((n) => n.id === l.nodeId);
        if (!nd) continue;
        const px = toX(nd.x);
        const py = toY(nd.y);
        ctx.strokeStyle = '#DC2626';
        ctx.fillStyle = '#DC2626';
        ctx.lineWidth = 2.4;
        ctx.font = 'bold 11px monospace';

        if (Math.abs(l.fx) > 1e-3) {
          const dir = l.fx > 0 ? 1 : -1;
          const xStart = px - dir * 42;
          const xTip = px - dir * 6;
          ctx.beginPath();
          ctx.moveTo(xStart, py);
          ctx.lineTo(xTip, py);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(xTip, py);
          ctx.lineTo(xTip - dir * 8, py - 4);
          ctx.lineTo(xTip - dir * 8, py + 4);
          ctx.closePath();
          ctx.fill();
          ctx.textAlign = dir > 0 ? 'right' : 'left';
          ctx.fillText(`${Math.abs(l.fx).toFixed(0)} kN`, xStart - dir * 6, py + 4);
        }
        if (Math.abs(l.fy) > 1e-3) {
          const isDown = l.fy < 0;
          const hasMemberAbove = model.members.some((mm) => {
            const otherId =
              mm.startNodeId === nd.id ? mm.endNodeId : mm.endNodeId === nd.id ? mm.startNodeId : '';
            const other = otherId ? model.nodes.find((nn) => nn.id === otherId) : undefined;
            return Boolean(other && other.y > nd.y + 0.2 && Math.abs(other.x - nd.x) < 0.25);
          });
          const hasMemberBelow = model.members.some((mm) => {
            const otherId =
              mm.startNodeId === nd.id ? mm.endNodeId : mm.endNodeId === nd.id ? mm.startNodeId : '';
            const other = otherId ? model.nodes.find((nn) => nn.id === otherId) : undefined;
            return Boolean(other && other.y < nd.y - 0.2 && Math.abs(other.x - nd.x) < 0.25);
          });
          const pullDownBelow = isDown && nd.support === 'none' && hasMemberAbove && !hasMemberBelow;
          const yStart = pullDownBelow ? py + 6 : isDown ? py - 46 : py + 46;
          const yTip = pullDownBelow ? py + 44 : isDown ? py - 6 : py + 6;
          const headDir = isDown ? 1 : -1;
          const staggerOffset = (nodalVertIdx % 2) * (isDown && !pullDownBelow ? -14 : 14);
          nodalVertIdx += 1;
          ctx.beginPath();
          ctx.moveTo(px, yStart);
          ctx.lineTo(px, yTip);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(px, yTip);
          ctx.lineTo(px - 4.5, yTip - headDir * 8);
          ctx.lineTo(px + 4.5, yTip - headDir * 8);
          ctx.closePath();
          ctx.fill();
          ctx.textAlign = 'center';
          ctx.fillText(
            `${Math.abs(l.fy).toFixed(0)} kN`,
            px,
            (pullDownBelow ? yTip + 14 : isDown ? yStart - 8 : yStart + 14) + staggerOffset
          );
        }
        if (Math.abs(l.mz) > 1e-3) {
          const isCw = l.mz < 0;
          const rArc = 16;
          const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
          const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
          ctx.strokeStyle = '#7C3AED';
          ctx.fillStyle = '#7C3AED';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(px, py, rArc, aStart, aEnd, !isCw);
          ctx.stroke();
          const xE = px + Math.cos(aEnd) * rArc;
          const yE = py + Math.sin(aEnd) * rArc;
          const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
          const tx = Math.cos(tang);
          const ty = Math.sin(tang);
          ctx.beginPath();
          ctx.moveTo(xE, yE);
          ctx.lineTo(xE - tx * 8 - ty * 4, yE - ty * 8 + tx * 4);
          ctx.lineTo(xE - tx * 8 + ty * 4, yE - ty * 8 - tx * 4);
          ctx.closePath();
          ctx.fill();
          ctx.font = 'bold 11px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`M=${Math.abs(l.mz).toFixed(1)} kNm`, px + rArc + 6, py - 8);
        }
      } else if (l.type === 'moment') {
        if (Math.abs(l.magnitude) < 1e-4) continue;
        const m = model.members.find((mm) => mm.id === l.memberId);
        if (!m) continue;
        const n1 = model.nodes.find((n) => n.id === m.startNodeId);
        const n2 = model.nodes.find((n) => n.id === m.endNodeId);
        if (!n1 || !n2) continue;
        const mx = toX(n1.x + l.positionRatio * (n2.x - n1.x));
        const my = toY(n1.y + l.positionRatio * (n2.y - n1.y));
        const isCw = l.magnitude < 0;
        const rArc = 16;
        const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
        const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
        ctx.strokeStyle = '#7C3AED';
        ctx.fillStyle = '#7C3AED';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(mx, my, rArc, aStart, aEnd, !isCw);
        ctx.stroke();
        const xE = mx + Math.cos(aEnd) * rArc;
        const yE = my + Math.sin(aEnd) * rArc;
        const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
        const tx = Math.cos(tang);
        const ty = Math.sin(tang);
        ctx.beginPath();
        ctx.moveTo(xE, yE);
        ctx.lineTo(xE - tx * 8 - ty * 4, yE - ty * 8 + tx * 4);
        ctx.lineTo(xE - tx * 8 + ty * 4, yE - ty * 8 - tx * 4);
        ctx.closePath();
        ctx.fill();
        const isVerticalCol = Math.abs(n2.x - n1.x) < 0.25;
        ctx.font = 'bold 11px monospace';
        if (isVerticalCol) {
          const fitsRight = mx + rArc + 115 < width - 20;
          ctx.textAlign = fitsRight ? 'left' : 'right';
          ctx.fillText(
            `M=${Math.abs(l.magnitude).toFixed(1)} kNm (${isCw ? 'CW' : 'CCW'})`,
            fitsRight ? mx + rArc + 6 : mx - rArc - 6,
            my + 4
          );
        } else {
          ctx.textAlign = 'center';
          ctx.fillText(`M=${Math.abs(l.magnitude).toFixed(1)} kNm (${isCw ? 'CW' : 'CCW'})`, mx, my - 24);
        }
      } else if (l.type === 'distributed') {
        if (Math.abs(l.startMag) < 1e-4 && Math.abs(l.endMag) < 1e-4) continue;
        const m = model.members.find((mm) => mm.id === l.memberId);
        if (!m) continue;
        const n1 = model.nodes.find((n) => n.id === m.startNodeId);
        const n2 = model.nodes.find((n) => n.id === m.endNodeId);
        if (!n1 || !n2) continue;
        const mLen = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
        const cos = (n2.x - n1.x) / mLen;
        const sin = (n2.y - n1.y) / mLen;
        const { dirX, dirY } = getDistributedArrowVector(l.direction, 1, cos, sin);
        const sux = dirX;
        const suy = -dirY;
        const perpX = -suy;
        const perpY = sux;

        const sx1 = toX(n1.x + l.startRatio * (n2.x - n1.x));
        const sy1 = toY(n1.y + l.startRatio * (n2.y - n1.y));
        const sx2 = toX(n1.x + l.endRatio * (n2.x - n1.x));
        const sy2 = toY(n1.y + l.endRatio * (n2.y - n1.y));

        const maxAbsQ = Math.max(Math.abs(l.startMag), Math.abs(l.endMag), 1e-4);
        const h1 = Math.abs(l.startMag) > 1e-4 ? Math.max(10, (Math.abs(l.startMag) / maxAbsQ) * 28) : 0;
        const h2 = Math.abs(l.endMag) > 1e-4 ? Math.max(10, (Math.abs(l.endMag) / maxAbsQ) * 28) : 0;
        const sgn1 = l.startMag < 0 ? -1 : 1;
        const sgn2 = l.endMag < 0 ? -1 : 1;
        const ox1 = sx1 - sux * sgn1 * h1;
        const oy1 = sy1 - suy * sgn1 * h1;
        const ox2 = sx2 - sux * sgn2 * h2;
        const oy2 = sy2 - suy * sgn2 * h2;

        ctx.fillStyle = 'rgba(217, 119, 6, 0.16)';
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx1, sy1);
        ctx.lineTo(ox1, oy1);
        ctx.lineTo(ox2, oy2);
        ctx.lineTo(sx2, sy2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        const arrowCount = 6;
        ctx.fillStyle = '#D97706';
        for (let ai = 0; ai < arrowCount; ai++) {
          const t = ai / (arrowCount - 1);
          const qt = l.startMag + t * (l.endMag - l.startMag);
          if (Math.abs(qt) <= 1e-4) continue;
          const sgn = qt < 0 ? -1 : 1;
          const ah = Math.max(10, (Math.abs(qt) / maxAbsQ) * 28);
          const ax = sx1 + t * (sx2 - sx1);
          const ay = sy1 + t * (sy2 - sy1);
          const dxA = sux * sgn;
          const dyA = suy * sgn;
          const tailX = ax - dxA * ah;
          const tailY = ay - dyA * ah;
          const tipX = ax - dxA * 2;
          const tipY = ay - dyA * 2;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(tipX - dxA * 6 + perpX * 3, tipY - dyA * 6 + perpY * 3);
          ctx.lineTo(tipX - dxA * 6 - perpX * 3, tipY - dyA * 6 - perpY * 3);
          ctx.closePath();
          ctx.fill();
        }

        const midSign = l.startMag + l.endMag < 0 ? -1 : 1;
        const outX = -sux * midSign;
        const outY = -suy * midSign;
        const lblX = (ox1 + ox2) / 2 + outX * 10;
        const lblY = (oy1 + oy2) / 2 + outY * 10 + (Math.abs(outY) < 0.35 ? 4 : outY > 0 ? 12 : -4);
        ctx.fillStyle = '#B45309';
        ctx.font = 'bold 12px monospace';
        ctx.textAlign = Math.abs(outX) > 0.55 ? (outX > 0 ? 'left' : 'right') : 'center';
        ctx.fillText(
          Math.abs(l.startMag - l.endMag) < 1e-4
            ? `q = ${Math.abs(l.startMag)} kN/m`
            : `q = ${Math.abs(l.startMag)}..${Math.abs(l.endMag)} kN/m`,
          lblX,
          lblY
        );
      }
    }
  }

  return canvas.toDataURL('image/png');
}

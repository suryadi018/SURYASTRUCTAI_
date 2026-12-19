import { useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Grid,
  Download,
  FileCode2,
} from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';
import { getDistributedArrowVector, resolvePointLoadVector } from '../engine/loadVectors';
import { renderReportDiagramPng, type DiagramKind } from '../utils/diagramExport';

export type DiagramMode = 'FBD' | 'N' | 'Q' | 'M' | 'DEFORM' | 'ALL';

interface SvgDiagramCanvasProps {
  model: StructuralModel;
  result: AnalysisResult;
  mode: DiagramMode;
  onModeChange: (m: DiagramMode) => void;
  forceUnit?: 'kN' | 'N';
  lengthUnit?: 'm' | 'mm';
  animationFactor?: number; // 0..1 for animation sweeps
  sweepProgress?: number; // 0..1 horizontal force propagation sweep
  flowPhase?: number; // 0..1 flowing particle phase
  highlightMemberLabels?: string[];
  highlightNodeLabels?: string[];
  focusAnnotation?: string;
  onClearFocus?: () => void;
}

export function SvgDiagramCanvas({
  model,
  result,
  mode,
  onModeChange,
  forceUnit = 'kN',
  lengthUnit = 'm',
  animationFactor = 1,
  sweepProgress = 1,
  flowPhase = 0,
  highlightMemberLabels = [],
  highlightNodeLabels = [],
  focusAnnotation,
  onClearFocus,
}: SvgDiagramCanvasProps) {
  const norm = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hlMembers = new Set(highlightMemberLabels.map(norm));
  const hlNodes = new Set(highlightNodeLabels.map(norm));
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<{
    s: number;
    x: number;
    y: number;
    N: number;
    Q: number;
    M: number;
    deflMM: number;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const fMult = forceUnit === 'N' ? 1000 : 1;
  const lMult = lengthUnit === 'mm' ? 1000 : 1;
  const mMult = fMult * lMult;

  const maxAmp = {
    N: Math.max(0.01, Math.abs(result.extrema.maxN), Math.abs(result.extrema.minN)),
    Q: Math.max(0.01, Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)),
    M: Math.max(0.01, Math.abs(result.extrema.maxM), Math.abs(result.extrema.minM)),
    DEFORM: Math.max(1e-6, result.extrema.maxDeflectionMM / 1000),
  };

  const isPureAxialTruss =
    model.structureType === 'truss' &&
    Math.abs(result.extrema.maxQ) < 0.05 &&
    Math.abs(result.extrema.minQ) < 0.05 &&
    Math.abs(result.extrema.maxM) < 0.05 &&
    Math.abs(result.extrema.minM) < 0.05;
  const isTruss = model.structureType === 'truss';

  const panels: Array<{ kind: Exclude<DiagramMode, 'ALL'>; title: string; color: string; unit: string }> =
    mode === 'ALL'
      ? isPureAxialTruss
        ? [
            { kind: 'FBD', title: 'Free Body Diagram (FBD)', color: '#06B6D4', unit: forceUnit },
            { kind: 'N', title: 'Normal Force Diagram (N) — Tarik (+) / Tekan (-)', color: '#EF4444', unit: forceUnit },
            { kind: 'DEFORM', title: 'Deformation Diagram (Skala Diperbesar)', color: '#10B981', unit: 'mm' },
          ]
        : [
            { kind: 'FBD', title: 'Free Body Diagram (FBD)', color: '#06B6D4', unit: forceUnit },
            { kind: 'N', title: 'Normal Force Diagram (N)', color: '#0EA5E9', unit: forceUnit },
            { kind: 'Q', title: 'Shear Force Diagram (Q)', color: '#3B82F6', unit: forceUnit },
            { kind: 'M', title: 'Bending Moment Diagram (M)', color: '#EF4444', unit: `${forceUnit}·${lengthUnit}` },
            { kind: 'DEFORM', title: 'Deformation Diagram', color: '#10B981', unit: 'mm' },
          ]
      : [
          {
            kind: mode,
            title:
              mode === 'FBD'
                ? 'Free Body Diagram (FBD)'
                : mode === 'N'
                  ? isTruss
                    ? 'Normal Force Diagram (N) — Tarik (+) / Tekan (-)'
                    : 'Normal Force Diagram (N)'
                  : mode === 'Q'
                    ? 'Shear Force Diagram (Q)'
                    : mode === 'M'
                      ? 'Bending Moment Diagram (M)'
                      : 'Deformation Diagram',
            color:
              mode === 'FBD'
                ? '#06B6D4'
                : mode === 'N'
                  ? '#0EA5E9'
                  : mode === 'Q'
                    ? '#3B82F6'
                    : mode === 'M'
                      ? '#EF4444'
                      : '#10B981',
            unit:
              mode === 'M'
                ? `${forceUnit}·${lengthUnit}`
                : mode === 'DEFORM'
                  ? 'mm'
                  : forceUnit,
          },
        ];

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `suryastruct_${mode.toLowerCase()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = async () => {
    const kind: DiagramKind = mode === 'ALL' ? 'M' : mode;
    const dataUrl = await renderReportDiagramPng(model, result, kind);
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `suryastruct_${kind.toLowerCase()}.png`;
    a.click();
  };

  // Compute bounding box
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
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(0.05, maxY - minY);
  const isHorizontal = spanY < 0.2;
  const isTall = !isHorizontal && spanY > spanX * 0.9;
  const isDense = model.members.length > 8 || model.nodes.length > 10;

  const svgWidth = 960;
  const panelHeight =
    mode === 'ALL'
      ? isHorizontal
        ? 220
        : isTall
          ? 365
          : 300
      : isHorizontal
        ? 380
        : isTall
          ? 485
          : 430;
  const svgHeight = panels.length * panelHeight;

  const sidePad = isDense ? 130 : 105;
  const topPad = isHorizontal ? 58 : 88;
  const botPad = isHorizontal ? 54 : 84;
  const drawW = svgWidth - sidePad * 2;
  const drawH = Math.max(80, panelHeight - topPad - botPad);
  const scaleX = drawW / spanX;
  const scaleY = isHorizontal ? scaleX : drawH / spanY;
  const scale = isHorizontal ? scaleX : Math.min(scaleX, scaleY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const rawMinStep = 52 / Math.max(1, scale);
  const niceSteps = [0.5, 1, 2, 5, 10, 20, 50, 100];
  const gridStep = niceSteps.find((s) => s >= rawMinStep) ?? Math.ceil(rawMinStep / 10) * 10;
  const firstGridX = Math.ceil((minX - 1e-6) / gridStep) * gridStep;
  const gridTicks: number[] = [];
  for (let gx = firstGridX; gx <= maxX + 1e-6; gx += gridStep) {
    gridTicks.push(Number(gx.toFixed(4)));
  }

  const clampedSweep = Math.max(0, Math.min(1, sweepProgress));
  const sweepXCoord = minX + spanX * clampedSweep;

  return (
    <div className="flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0C1322] overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090E1A]">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900">
          {(['FBD', 'N', 'Q', 'M', 'DEFORM', 'ALL'] as DiagramMode[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => onModeChange(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === tab
                  ? 'bg-white dark:bg-cyan-500 text-slate-900 dark:text-slate-950 shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab === 'DEFORM' ? 'Deformasi' : tab === 'ALL' ? 'Semua Diagram' : tab}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
            aria-label="Zoom In Diagram"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
            aria-label="Zoom Out Diagram"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Reset Zoom and Pan"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            aria-label="Toggle Grid"
            className={`p-2 rounded-lg border transition-colors ${
              showGrid
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            PNG
          </button>
          <button
            type="button"
            onClick={handleExportSvg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            SVG
          </button>
        </div>
      </div>

      {/* Hover coordinate telemetry strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-2 text-xs font-mono border-b border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-[#080D18] text-slate-600 dark:text-slate-400">
        <span>
          Zoom: {(zoom * 100).toFixed(0)}% · Drag canvas to pan · Hover member points for exact values
        </span>
        {hoverInfo ? (
          <span className="text-cyan-600 dark:text-cyan-400 font-medium">
            x={(hoverInfo.x * lMult).toFixed(2)} {lengthUnit} · N={(hoverInfo.N * fMult).toFixed(2)} {forceUnit} · Q={(hoverInfo.Q * fMult).toFixed(2)} {forceUnit} · M={(hoverInfo.M * mMult).toFixed(2)} {forceUnit}·{lengthUnit} · δ={hoverInfo.deflMM.toFixed(3)} mm
          </span>
        ) : isPureAxialTruss ? (
          <span>
            Rangka Aksial Murni (Q=0, M=0) · N_Tarik(+)={(result.extrema.maxN * fMult).toFixed(1)} · N_Tekan(-)=
            {(result.extrema.minN * fMult).toFixed(1)} {forceUnit} · δ_max={result.extrema.maxDeflectionMM.toFixed(3)} mm
          </span>
        ) : (
          <span>
            M_max(+) = {(result.extrema.maxM * mMult).toFixed(2)} · Q_max = {(Math.max(Math.abs(result.extrema.maxQ), Math.abs(result.extrema.minQ)) * fMult).toFixed(2)} · δ_max = {result.extrema.maxDeflectionMM.toFixed(3)} mm
          </span>
        )}
      </div>

      {/* Active Question Focus Annotation Banner */}
      {focusAnnotation && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200">
          <span className="font-semibold">
            Fokus Plot: {focusAnnotation}
          </span>
          {onClearFocus && (
            <button
              type="button"
              onClick={onClearFocus}
              className="text-[11px] font-semibold underline hover:text-amber-600 dark:hover:text-amber-100"
            >
              Hapus Sorotan
            </button>
          )}
        </div>
      )}

      {/* Interactive SVG Viewport */}
      <div
        className="relative overflow-hidden cursor-grab active:cursor-grabbing bg-white dark:bg-[#070B14]"
        onMouseDown={(e) => {
          setDragging(true);
          setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-auto select-none"
          data-testid="structural-diagram-svg"
        >
          <defs>
            {panels.map((panel, pIdx) => (
              <clipPath key={`clip-${panel.kind}`} id={`panel-clip-${panel.kind}`}>
                <rect x={0} y={pIdx * panelHeight} width={svgWidth} height={panelHeight} />
              </clipPath>
            ))}
          </defs>
          <g transform={`translate(${pan.x}, ${pan.y}) translate(${svgWidth / 2}, ${svgHeight / 2}) scale(${zoom}) translate(${-svgWidth / 2}, ${-svgHeight / 2})`}>
            {panels.map((panel, pIdx) => {
              const topY = pIdx * panelHeight;
              const originX = svgWidth / 2 - midX * scale;
              const originY = isHorizontal
                ? topY + topPad + drawH * 0.52
                : topY + topPad + drawH / 2 + midY * scale;

              const toX = (x: number) => originX + x * scale;
              const toY = (y: number) => originY - y * scale;
              const ampPx = isHorizontal
                ? mode === 'ALL'
                  ? 52
                  : 100
                : isDense
                  ? Math.min(14, Math.max(7, scale * 0.28))
                  : 30;
              const placedForceLabels: Array<{ x: number; y: number }> = [];
              const allZeroTrussPanel =
                (panel.kind === 'Q' && maxAmp.Q < 0.02) ||
                (panel.kind === 'M' && maxAmp.M < 0.02);

              return (
                <g key={panel.kind} clipPath={`url(#panel-clip-${panel.kind})`}>
                  {/* Panel divider */}
                  {pIdx > 0 && (
                    <line
                      x1={20}
                      y1={topY}
                      x2={svgWidth - 20}
                      y2={topY}
                      stroke="currentColor"
                      className="text-slate-200 dark:text-slate-800"
                      strokeWidth={1}
                    />
                  )}

                  {/* Grid lines */}
                  {showGrid &&
                    gridTicks.map((gx, gi) => {
                      const sx = toX(gx);
                      return (
                        <g key={`grid-${pIdx}-${gi}`}>
                          <line
                            x1={sx}
                            y1={topY + 34}
                            x2={sx}
                            y2={topY + panelHeight - 24}
                            stroke="currentColor"
                            className="text-slate-100 dark:text-slate-900"
                            strokeWidth={1}
                          />
                          <text
                            x={sx}
                            y={topY + panelHeight - 8}
                            textAnchor="middle"
                            fontSize={10}
                            className="fill-slate-400 font-mono"
                          >
                            {Number((gx * lMult).toFixed(1))} {lengthUnit}
                          </text>
                        </g>
                      );
                    })}

                  {/* Panel Header */}
                  <text
                    x={28}
                    y={topY + 24}
                    fontSize={12}
                    fontWeight={700}
                    className="fill-slate-800 dark:fill-slate-200"
                  >
                    {panel.title}
                  </text>
                  <text
                    x={svgWidth - 28}
                    y={topY + 24}
                    textAnchor="end"
                    fontSize={11}
                    className="fill-slate-500 font-mono"
                  >
                    Satuan: {panel.unit}
                  </text>

                  {/* N / Q / M Curve Fill + Stroke */}
                  {(panel.kind === 'N' || panel.kind === 'Q' || panel.kind === 'M') &&
                    result.memberDiagrams.map((md) => {
                      if (md.samples.length === 0) return null;
                      const dx = md.x2 - md.x1;
                      const dy = md.y2 - md.y1;
                      const L = Math.hypot(dx, dy) || 1;
                      const mathSignDir = panel.kind === 'M' ? -1 : 1;
                      const nx = (-dy / L) * mathSignDir;
                      const ny = -(dx / L) * mathSignDir;
                      const denom =
                        panel.kind === 'N'
                          ? maxAmp.N
                          : panel.kind === 'Q'
                            ? maxAmp.Q
                            : maxAmp.M;

                      const getVal = (s: (typeof md.samples)[0]) =>
                        panel.kind === 'N' ? s.N : panel.kind === 'Q' ? s.Q : s.M;

                      const activeSamples =
                        clampedSweep >= 0.99
                          ? md.samples
                          : md.samples.filter((s) => s.x <= sweepXCoord + 1e-4);
                      if (activeSamples.length === 0) return null;

                      const midSample = activeSamples[Math.floor(activeSamples.length / 2)];
                      const midAxialVal = midSample.N * animationFactor;
                      const isColorTrussN = panel.kind === 'N' && isTruss;
                      const axialColor =
                        midAxialVal > 0.05
                          ? '#EF4444'
                          : midAxialVal < -0.05
                            ? '#3B82F6'
                            : '#64748B';
                      const effectiveColor = isColorTrussN ? axialColor : panel.color;

                      const points = activeSamples.map((s) => {
                        const v = getVal(s) * animationFactor;
                        const off = isColorTrussN && isDense ? 0 : (v / denom) * ampPx;
                        return {
                          px: toX(s.x) + nx * off,
                          py: toY(s.y) + ny * off,
                          val: v,
                          s,
                        };
                      });

                      const lastSample = activeSamples[activeSamples.length - 1];
                      const polyPoints = [
                        `${toX(activeSamples[0].x)},${toY(activeSamples[0].y)}`,
                        ...points.map((p) => `${p.px},${p.py}`),
                        `${toX(lastSample.x)},${toY(lastSample.y)}`,
                      ].join(' ');

                      const linePoints = points.map((p) => `${p.px},${p.py}`).join(' ');

                      // Pick start, max-abs, and end cleanly without colliding on dense trusses/zero members
                      let peak = points[0];
                      for (const p of points) {
                        if (Math.abs(p.val) > Math.abs(peak.val)) peak = p;
                      }
                      const midPoint = points[Math.floor(points.length / 2)];
                      const allZero = Math.abs(peak.val) < 1e-3 && Math.abs(points[0].val) < 1e-3;
                      const memberPxLen = Math.hypot(
                        toX(md.x2) - toX(md.x1),
                        toY(md.y2) - toY(md.y1)
                      );
                      const rawMarkers = isDense
                        ? allZero || (allZeroTrussPanel && Math.abs(peak.val) < 1e-2)
                          ? []
                          : [midPoint]
                        : allZero
                          ? [midPoint]
                          : [
                              points[0],
                              ...(Math.hypot(peak.px - points[0].px, peak.py - points[0].py) > 18 &&
                              Math.hypot(
                                peak.px - points[points.length - 1].px,
                                peak.py - points[points.length - 1].py
                              ) > 18
                                ? [peak]
                                : []),
                              points[points.length - 1],
                            ];

                      const markers = rawMarkers.filter((pt) => {
                        if (!isDense) return true;
                        if (memberPxLen < 32) return false;
                        const labelSign = pt.val >= 0 ? 1 : -1;
                        const cxLabel = isColorTrussN ? pt.px : pt.px + nx * labelSign * 11;
                        const cyLabel = isColorTrussN ? pt.py : pt.py + ny * labelSign * 11;
                        const tooClose = placedForceLabels.some(
                          (p) => Math.hypot(p.x - cxLabel, p.y - cyLabel) < 36
                        );
                        if (tooClose) return false;
                        placedForceLabels.push({ x: cxLabel, y: cyLabel });
                        return true;
                      });

                      const axialRatio = Math.min(1, Math.abs(midAxialVal) / Math.max(0.01, maxAmp.N));
                      const barStrokeWidth = isColorTrussN
                        ? isDense
                          ? 2.6 + axialRatio * 2.6
                          : 3.5 + axialRatio * 3
                        : isDense
                          ? 1.8
                          : 2.5;

                      return (
                        <g key={`${panel.kind}-${md.memberId}`}>
                          {!(isColorTrussN && isDense) && (
                            <polygon
                              points={polyPoints}
                              fill={effectiveColor}
                              fillOpacity={0.2}
                            />
                          )}
                          <polyline
                            points={linePoints}
                            fill="none"
                            stroke={effectiveColor}
                            strokeWidth={barStrokeWidth}
                            strokeLinecap="round"
                          />
                          {markers.map((pt, mi) => {
                            const dispVal =
                              panel.kind === 'M' ? pt.val * mMult : pt.val * fMult;
                            const labelSign = pt.val >= 0 ? 1 : -1;
                            const lx = isColorTrussN
                              ? pt.px
                              : pt.px + nx * labelSign * (isDense ? 11 : 14);
                            const baseNyOffset = isColorTrussN
                              ? pt.py + 3
                              : pt.py +
                                ny * labelSign * (isDense ? 11 : 14) +
                                (Math.abs(ny) < 0.2 ? 4 : ny * labelSign > 0 ? 6 : -2);
                            const nodeLabelY = toY(pt.s.y) - 14;
                            const ly =
                              !isDense &&
                              !isColorTrussN &&
                              Math.abs(lx - pt.px) < 16 &&
                              Math.abs(baseNyOffset - nodeLabelY) < 12
                                ? nodeLabelY - 13
                                : baseNyOffset;
                            const txt =
                              isColorTrussN && dispVal > 0.05
                                ? `+${dispVal.toFixed(isDense ? 1 : 2)}`
                                : dispVal.toFixed(isDense ? 1 : 2);
                            const badgeW = Math.max(26, txt.length * (isDense ? 5.6 : 6.4) + 8);
                            return (
                              <g key={mi}>
                                {!isColorTrussN && (
                                  <circle
                                    cx={pt.px}
                                    cy={pt.py}
                                    r={isDense ? 2.5 : 3.5}
                                    fill={effectiveColor}
                                    className="cursor-pointer"
                                    onMouseEnter={() =>
                                      setHoverInfo({
                                        s: pt.s.s,
                                        x: pt.s.x,
                                        y: pt.s.y,
                                        N: pt.s.N,
                                        Q: pt.s.Q,
                                        M: pt.s.M,
                                        deflMM: Math.hypot(pt.s.dx, pt.s.dy) * 1000,
                                      })
                                    }
                                  />
                                )}
                                {(isDense || isColorTrussN) && (
                                  <rect
                                    x={(allZero && !isColorTrussN ? pt.px : lx) - badgeW / 2}
                                    y={(allZero && !isColorTrussN ? pt.py - 10 : ly) - 9}
                                    width={badgeW}
                                    height={12}
                                    rx={4}
                                    fill="#070B14"
                                    fillOpacity={0.85}
                                    stroke={effectiveColor}
                                    strokeOpacity={0.6}
                                    strokeWidth={0.8}
                                  />
                                )}
                                <text
                                  x={allZero && !isColorTrussN ? pt.px : lx}
                                  y={allZero && !isColorTrussN ? pt.py - 10 : ly}
                                  textAnchor="middle"
                                  fontSize={isDense ? 8 : 9.5}
                                  fontWeight={700}
                                  fill={isColorTrussN ? effectiveColor : undefined}
                                  className={
                                    isColorTrussN
                                      ? 'font-mono'
                                      : 'fill-slate-800 dark:fill-slate-100 font-mono'
                                  }
                                >
                                  {txt}
                                </text>
                              </g>
                            );
                          })}
                        </g>
                      );
                    })}

                  {/* Truss N Inline Color Legend */}
                  {panel.kind === 'N' && isTruss && (
                    <g transform={`translate(${svgWidth - 315}, ${topY + 34})`}>
                      <rect
                        x={0}
                        y={0}
                        width={288}
                        height={20}
                        rx={6}
                        className="fill-slate-100 dark:fill-slate-900/90 stroke-slate-300 dark:stroke-slate-700"
                        strokeWidth={1}
                      />
                      <rect x={10} y={6} width={8} height={8} rx={2} fill="#EF4444" />
                      <text x={22} y={13} fontSize={9.5} fontWeight={700} fill="#EF4444" className="font-mono">
                        Tarik (+)
                      </text>
                      <rect x={92} y={6} width={8} height={8} rx={2} fill="#3B82F6" />
                      <text x={104} y={13} fontSize={9.5} fontWeight={700} fill="#3B82F6" className="font-mono">
                        Tekan (-)
                      </text>
                      <rect x={176} y={6} width={8} height={8} rx={2} fill="#64748B" />
                      <text x={188} y={13} fontSize={9.5} fontWeight={700} fill="#94A3B8" className="font-mono">
                        Batang Nol (0)
                      </text>
                    </g>
                  )}

                  {allZeroTrussPanel && (
                    <g>
                      <rect
                        x={svgWidth / 2 - 220}
                        y={topY + panelHeight / 2 - 22}
                        width={440}
                        height={44}
                        rx={8}
                        className="fill-slate-100/95 dark:fill-slate-900/95 stroke-cyan-500/40"
                        strokeWidth={1.2}
                      />
                      <text
                        x={svgWidth / 2}
                        y={topY + panelHeight / 2 - 3}
                        textAnchor="middle"
                        fontSize={11.5}
                        fontWeight={700}
                        className="fill-cyan-700 dark:fill-cyan-300 font-mono"
                      >
                        {panel.kind === 'Q' ? 'Q = 0.00 kN (Gaya Geser Nol)' : 'M = 0.00 kN·m (Momen Lentur Nol)'}
                      </text>
                      <text
                        x={svgWidth / 2}
                        y={topY + panelHeight / 2 + 13}
                        textAnchor="middle"
                        fontSize={10}
                        className="fill-slate-600 dark:fill-slate-400"
                      >
                        Rangka batang bersendi ideal hanya memikul gaya aksial murni (lihat Diagram N)
                      </text>
                    </g>
                  )}

                  {/* Deformed Curve */}
                  {panel.kind === 'DEFORM' && (() => {
                    const deformTargetPx = isHorizontal
                      ? mode === 'ALL'
                        ? 44
                        : 88
                      : isDense
                        ? Math.min(26, Math.max(14, scale * 0.55))
                        : 42;
                    const defScale = (deformTargetPx * animationFactor) / maxAmp.DEFORM;
                    let peakPt: { px: number; py: number; mm: number } | null = null;
                    for (const md of result.memberDiagrams) {
                      for (const s of md.samples) {
                        const mm = Math.hypot(s.dx, s.dy) * 1000;
                        if (!peakPt || mm > peakPt.mm) {
                          peakPt = {
                            px: toX(s.x) + s.dx * defScale,
                            py: toY(s.y) - s.dy * defScale,
                            mm,
                          };
                        }
                      }
                    }
                    return (
                      <g>
                        {result.memberDiagrams.map((md) => {
                          const activeSamples =
                            clampedSweep >= 0.99
                              ? md.samples
                              : md.samples.filter((s) => s.x <= sweepXCoord + 1e-4);
                          if (activeSamples.length < 2) return null;
                          const pts = activeSamples
                            .map((s) => `${toX(s.x) + s.dx * defScale},${toY(s.y) - s.dy * defScale}`)
                            .join(' ');
                          return (
                            <polyline
                              key={`def-${md.memberId}`}
                              points={pts}
                              fill="none"
                              stroke="#10B981"
                              strokeWidth={isDense ? 2.6 : 3.2}
                              strokeLinecap="round"
                            />
                          );
                        })}
                        {peakPt && (
                          <g>
                            <circle cx={peakPt.px} cy={peakPt.py} r={4.5} fill="#10B981" stroke="#070B14" strokeWidth={1.5} />
                            <rect
                              x={svgWidth - 230}
                              y={topY + 34}
                              width={202}
                              height={22}
                              rx={6}
                              className="fill-slate-100 dark:fill-slate-900/90 stroke-emerald-500/40"
                              strokeWidth={1}
                            />
                            <text
                              x={svgWidth - 129}
                              y={topY + 48}
                              textAnchor="middle"
                              fontSize={10}
                              fontWeight={700}
                              fill="#10B981"
                              className="font-mono"
                            >
                              δ_max = {(peakPt.mm * animationFactor).toFixed(3)} mm
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })()}

                  {/* Sweeping Propagation Wavefront Indicator */}
                  {clampedSweep > 0.01 && clampedSweep < 0.99 && (
                    <g>
                      <line
                        x1={toX(sweepXCoord)}
                        y1={topY + 32}
                        x2={toX(sweepXCoord)}
                        y2={topY + panelHeight - 26}
                        stroke="#06B6D4"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        opacity={0.85}
                      />
                      <circle
                        cx={toX(sweepXCoord)}
                        cy={topY + 34}
                        r={3.5}
                        fill="#06B6D4"
                      />
                    </g>
                  )}

                  {/* Structural Members Base Geometry + Interactive Hover Hit Targets */}
                  {model.members.map((m) => {
                    const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                    const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                    if (!n1 || !n2) return null;
                    const md = result.memberDiagrams.find((d) => d.memberId === m.id);
                    const hideBaseMemberOverColorTrussN = panel.kind === 'N' && isTruss;
                    const isMemberHighlighted =
                      hlMembers.has(norm(m.label)) ||
                      hlMembers.has(norm(`${n1.label}${n2.label}`)) ||
                      hlMembers.has(norm(`${n2.label}${n1.label}`));
                    const midPxX = (toX(n1.x) + toX(n2.x)) / 2;
                    const midPxY = (toY(n1.y) + toY(n2.y)) / 2;
                    return (
                      <g key={`mem-${panel.kind}-${m.id}`}>
                        {isMemberHighlighted && (
                          <>
                            <line
                              x1={toX(n1.x)}
                              y1={toY(n1.y)}
                              x2={toX(n2.x)}
                              y2={toY(n2.y)}
                              stroke="#F59E0B"
                              strokeWidth={isDense ? 8 : 11}
                              strokeOpacity={0.38}
                              strokeLinecap="round"
                            />
                            <rect
                              x={midPxX - 18}
                              y={midPxY - 19}
                              width={36}
                              height={15}
                              rx={4}
                              fill="#F59E0B"
                            />
                            <text
                              x={midPxX}
                              y={midPxY - 8.5}
                              textAnchor="middle"
                              fontSize={9}
                              fontWeight={800}
                              fill="#0F172A"
                              className="font-mono"
                            >
                              {m.label}
                            </text>
                          </>
                        )}
                        {!hideBaseMemberOverColorTrussN && (
                          <line
                            x1={toX(n1.x)}
                            y1={toY(n1.y)}
                            x2={toX(n2.x)}
                            y2={toY(n2.y)}
                            stroke={isMemberHighlighted ? '#F59E0B' : 'currentColor'}
                            className={
                              isMemberHighlighted
                                ? ''
                                : panel.kind === 'DEFORM'
                                  ? 'text-slate-400 dark:text-slate-600'
                                  : 'text-slate-800 dark:text-slate-200'
                            }
                            strokeWidth={
                              isMemberHighlighted
                                ? isDense
                                  ? 4
                                  : 5.5
                                : panel.kind === 'DEFORM'
                                  ? 1.8
                                  : isDense
                                    ? 2.6
                                    : 4
                            }
                            strokeOpacity={
                              isMemberHighlighted
                                ? 1
                                : panel.kind === 'DEFORM'
                                  ? 0.36
                                  : allZeroTrussPanel
                                    ? 0.3
                                    : 1
                            }
                            strokeDasharray={panel.kind === 'DEFORM' && !isMemberHighlighted ? '6 4' : undefined}
                          />
                        )}
                        {md &&
                          md.samples.map((smp, si) => (
                            <circle
                              key={si}
                              cx={toX(smp.x)}
                              cy={toY(smp.y)}
                              r={6}
                              fill="transparent"
                              className="cursor-crosshair"
                              onMouseEnter={() =>
                                setHoverInfo({
                                  s: smp.s,
                                  x: smp.x,
                                  y: smp.y,
                                  N: smp.N,
                                  Q: smp.Q,
                                  M: smp.M,
                                  deflMM: Math.hypot(smp.dx, smp.dy) * 1000,
                                })
                              }
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Supports & Node Labels */}
                  {(() => {
                    const placedNodeLabels: Array<{ x: number; y: number }> = [];
                    const nodeDegreeMap = new Map<string, number>();
                    for (const n of model.nodes) nodeDegreeMap.set(n.id, 0);
                    for (const m of model.members) {
                      if (nodeDegreeMap.has(m.startNodeId) && nodeDegreeMap.has(m.endNodeId)) {
                        nodeDegreeMap.set(m.startNodeId, (nodeDegreeMap.get(m.startNodeId) ?? 0) + 1);
                        nodeDegreeMap.set(m.endNodeId, (nodeDegreeMap.get(m.endNodeId) ?? 0) + 1);
                      }
                    }
                    return model.nodes.map((n) => {
                      const isIsolatedNode = (nodeDegreeMap.get(n.id) ?? 0) === 0;
                      const sx = toX(n.x);
                      const sy = toY(n.y);
                      const hasRightLoad =
                        panel.kind === 'FBD' &&
                        model.loads.some((l) => l.type === 'nodal' && l.nodeId === n.id && l.fx > 0);
                      const hasTopLoad =
                        panel.kind === 'FBD' &&
                        model.loads.some((l) => l.type === 'nodal' && l.nodeId === n.id && l.fy < 0);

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
                        neighborXs.length > 0
                          ? neighborXs.reduce((a, b) => a + b, 0) / neighborXs.length
                          : n.x;

                      let anchor: 'start' | 'middle' | 'end' = 'middle';
                      let lblX = sx;
                      let lblY = sy - 14;

                      if (n.support === 'fixed') {
                        anchor = 'end';
                        lblX = sx - 16;
                        lblY = sy + 4;
                      } else if (isDense) {
                        if (hasTopLoad) {
                          anchor = 'end';
                          lblX = sx - 8;
                          lblY = sy + 3;
                        } else if (hasRightLoad || n.x < avgNbX - 0.08) {
                          anchor = 'end';
                          lblX = sx - 7;
                          lblY = sy + 3;
                        } else if (n.x > avgNbX + 0.08) {
                          anchor = 'start';
                          lblX = sx + 7;
                          lblY = sy + 3;
                        } else {
                          anchor = 'middle';
                          lblX = sx;
                          lblY = n.support !== 'none' ? sy - 9 : sy - 7;
                        }
                      } else if (hasRightLoad || hasTopLoad) {
                        anchor = 'end';
                        lblX = sx - 10;
                        lblY = sy - 10;
                      }

                      const shortDisplay =
                        isDense && n.label.length > 5
                          ? n.label
                              .replace(/_left$/i, '₁')
                              .replace(/_right$/i, '₂')
                              .replace(/_supp$/i, '')
                          : n.label;
                      const showLabel =
                        isIsolatedNode ||
                        !isDense ||
                        !placedNodeLabels.some(
                          (p) => Math.abs(p.x - lblX) < 24 && Math.abs(p.y - lblY) < 12
                        );
                      if (showLabel && isDense) {
                        placedNodeLabels.push({ x: lblX, y: lblY });
                      }

                      const isNodeHighlighted = hlNodes.has(norm(n.label));
                      return (
                        <g key={`sup-${panel.kind}-${n.id}`}>
                          {isNodeHighlighted && (
                            <>
                              <circle
                                cx={sx}
                                cy={sy}
                                r={14}
                                fill="rgba(245, 158, 11, 0.18)"
                                stroke="#F59E0B"
                                strokeWidth={2.2}
                              />
                              <circle
                                cx={sx}
                                cy={sy}
                                r={20}
                                fill="none"
                                stroke="#F59E0B"
                                strokeWidth={1.1}
                                strokeDasharray="3 3"
                                strokeOpacity={0.8}
                              />
                            </>
                          )}
                          {panel.kind === 'FBD' && isIsolatedNode && (
                            <circle
                              cx={sx}
                              cy={sy}
                              r={9}
                              fill="rgba(244, 63, 94, 0.14)"
                              stroke="#f43f5e"
                              strokeWidth={1.4}
                              strokeDasharray="3 2"
                            />
                          )}
                          {n.support === 'pin' && (
                            <polygon
                              points={`${sx},${sy} ${sx - 9},${sy + 15} ${sx + 9},${sy + 15}`}
                              className="fill-slate-300 dark:fill-slate-700 stroke-slate-800 dark:stroke-slate-200"
                              strokeWidth={1.5}
                            />
                          )}
                          {(n.support === 'roller' || n.support === 'roller_x') && (
                            <g>
                              <circle
                                cx={sx}
                                cy={sy + 8}
                                r={7}
                                className="fill-slate-300 dark:fill-slate-700 stroke-slate-800 dark:stroke-slate-200"
                                strokeWidth={1.5}
                              />
                              <line
                                x1={sx - 11}
                                y1={sy + 16}
                                x2={sx + 11}
                                y2={sy + 16}
                                className="stroke-slate-800 dark:stroke-slate-200"
                                strokeWidth={1.5}
                              />
                            </g>
                          )}
                          {n.support === 'fixed' && (
                            <rect
                              x={sx - 4}
                              y={sy - 14}
                              width={8}
                              height={28}
                              className="fill-slate-600 dark:fill-slate-400"
                            />
                          )}
                          {showLabel && (
                            <text
                              x={lblX}
                              y={lblY}
                              textAnchor={anchor}
                              fontSize={isDense ? 8.5 : 11}
                              fontWeight={700}
                              className={
                                panel.kind === 'FBD' && isIsolatedNode
                                  ? 'fill-rose-500'
                                  : 'fill-slate-700 dark:fill-slate-300'
                              }
                            >
                              {shortDisplay}
                            </text>
                          )}
                        </g>
                      );
                    });
                  })()}

                  {/* FBD Loads & Support Reactions */}
                  {panel.kind === 'FBD' && (
                    <g>
                      {[...result.reactions]
                        .sort((a, b) => a.x - b.x)
                        .map((r, rIdx, sortedRx) => {
                          const sx = toX(r.x);
                          const sy = toY(r.y);
                          const tightSupports =
                            isDense ||
                            sortedRx.some(
                              (other, oi) =>
                                oi !== rIdx &&
                                Math.abs(other.y - r.y) < 0.5 &&
                                Math.abs(toX(other.x) - sx) < 95
                            );
                          const ryOffset = tightSupports && rIdx % 2 === 1 ? 14 : 0;
                          const rxCollidesLeft = sortedRx.some(
                            (other, oi) =>
                              oi !== rIdx &&
                              Math.abs(other.y - r.y) < 0.5 &&
                              toX(other.x) < sx &&
                              sx - toX(other.x) < 90
                          );
                          const rxCollidesRight = sortedRx.some(
                            (other, oi) =>
                              oi !== rIdx &&
                              Math.abs(other.y - r.y) < 0.5 &&
                              toX(other.x) > sx &&
                              toX(other.x) - sx < 90
                          );
                          const placeRxSide: 'left' | 'right' =
                            r.Rx >= 0 && !rxCollidesLeft
                              ? 'left'
                              : !rxCollidesRight
                                ? 'right'
                                : 'left';
                          const rxLabelY =
                            (placeRxSide === 'left' && rxCollidesLeft) ||
                            (placeRxSide === 'right' && rxCollidesRight)
                              ? sy - 10
                              : sy + 4;
                          const shortRLabel =
                            r.label.length > 4 ? r.label.replace(/_supp$/i, '') : r.label;
                          return (
                            <g key={`rx-${r.nodeId}`}>
                              {Math.abs(r.Ry) > 1e-3 && (
                                <g>
                                  <line
                                    x1={sx}
                                    y1={r.Ry >= 0 ? sy + 36 + ryOffset : sy + 16}
                                    x2={sx}
                                    y2={r.Ry >= 0 ? sy + 16 : sy + 36 + ryOffset}
                                    stroke="#10B981"
                                    strokeWidth={2}
                                  />
                                  <polygon
                                    points={
                                      r.Ry >= 0
                                        ? `${sx},${sy + 16} ${sx - 4},${sy + 24} ${sx + 4},${sy + 24}`
                                        : `${sx},${sy + 36 + ryOffset} ${sx - 4},${sy + 28 + ryOffset} ${sx + 4},${sy + 28 + ryOffset}`
                                    }
                                    fill="#10B981"
                                  />
                                  <text
                                    x={sx}
                                    y={sy + 48 + ryOffset}
                                    textAnchor="middle"
                                    fontSize={tightSupports ? 8.5 : 10}
                                    fontWeight={600}
                                    className="fill-emerald-600 dark:fill-emerald-400 font-mono"
                                  >
                                    {tightSupports
                                      ? `R${shortRLabel}y=${(r.Ry * fMult * animationFactor).toFixed(1)}`
                                      : `R${shortRLabel}y=${(r.Ry * fMult * animationFactor).toFixed(2)} ${forceUnit}`}
                                  </text>
                                </g>
                              )}
                              {Math.abs(r.Rx) > 1e-3 && (
                                <g>
                                  <line
                                    x1={r.Rx >= 0 ? sx - 32 : sx + 32}
                                    y1={sy}
                                    x2={r.Rx >= 0 ? sx - 10 : sx + 10}
                                    y2={sy}
                                    stroke="#10B981"
                                    strokeWidth={2}
                                  />
                                  <polygon
                                    points={
                                      r.Rx >= 0
                                        ? `${sx - 10},${sy} ${sx - 18},${sy - 4} ${sx - 18},${sy + 4}`
                                        : `${sx + 10},${sy} ${sx + 18},${sy - 4} ${sx + 18},${sy + 4}`
                                    }
                                    fill="#10B981"
                                  />
                                  <text
                                    x={placeRxSide === 'left' ? sx - 36 : sx + 36}
                                    y={rxLabelY}
                                    textAnchor={placeRxSide === 'left' ? 'end' : 'start'}
                                    fontSize={tightSupports ? 8.5 : 10}
                                    fontWeight={600}
                                    className="fill-emerald-600 dark:fill-emerald-400 font-mono"
                                  >
                                    R{shortRLabel}x={(r.Rx * fMult * animationFactor).toFixed(tightSupports ? 1 : 2)}
                                  </text>
                                </g>
                              )}
                              {Math.abs(r.Mz) > 1e-3 && (() => {
                                const rArc = 14;
                                const isCw = r.Mz < 0;
                                const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
                                const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
                                const xS = sx + Math.cos(aStart) * rArc;
                                const yS = sy + Math.sin(aStart) * rArc;
                                const xE = sx + Math.cos(aEnd) * rArc;
                                const yE = sy + Math.sin(aEnd) * rArc;
                                const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
                                const tx = Math.cos(tang);
                                const ty = Math.sin(tang);
                                const pxPerp = -ty;
                                const pyPerp = tx;
                                return (
                                  <g>
                                    <path
                                      d={`M ${xS} ${yS} A ${rArc} ${rArc} 0 1 ${isCw ? 1 : 0} ${xE} ${yE}`}
                                      fill="none"
                                      stroke="#10B981"
                                      strokeWidth={1.8}
                                    />
                                    <polygon
                                      points={`${xE},${yE} ${xE - tx * 6 + pxPerp * 3},${yE - ty * 6 + pyPerp * 3} ${xE - tx * 6 - pxPerp * 3},${yE - ty * 6 - pyPerp * 3}`}
                                      fill="#10B981"
                                    />
                                    <text
                                      x={sx}
                                      y={sy + 61 + ryOffset}
                                      textAnchor="middle"
                                      fontSize={tightSupports ? 8.5 : 10}
                                      fontWeight={600}
                                      className="fill-emerald-600 dark:fill-emerald-400 font-mono"
                                    >
                                      M{shortRLabel}={(r.Mz * mMult * animationFactor).toFixed(2)}
                                    </text>
                                  </g>
                                );
                              })()}
                            </g>
                          );
                        })}

                      {model.loads.map((l) => {
                        if (l.type === 'point') {
                          if (Math.abs(l.magnitude) < 1e-4) return null;
                          const m = model.members.find((mm) => mm.id === l.memberId);
                          if (!m) return null;
                          const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                          const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                          if (!n1 || !n2) return null;
                          const px = toX(n1.x + l.positionRatio * (n2.x - n1.x));
                          const py = toY(n1.y + l.positionRatio * (n2.y - n1.y));
                          const { ux: mathUx, uy: mathUy } = resolvePointLoadVector(l.magnitude, l.angleDeg ?? 90);
                          const ux = mathUx;
                          const uy = -mathUy; // convert Y-up math vector to screen Y-down
                          const arrowLen = Math.max(14, 38 * animationFactor);
                          const tipGap = 4;
                          const sxEnd = px - ux * tipGap;
                          const syEnd = py - uy * tipGap;
                          const sxStart = px - ux * (arrowLen + tipGap);
                          const syStart = py - uy * (arrowLen + tipGap);
                          const perpX = -uy;
                          const perpY = ux;
                          const tPulse = flowPhase % 1;
                          const pulseX = sxStart + (sxEnd - sxStart) * tPulse;
                          const pulseY = syStart + (syEnd - syStart) * tPulse;
                          const textAnchor = Math.abs(ux) > 0.45 ? (ux > 0 ? 'end' : 'start') : 'middle';
                          const lblX = sxStart - ux * 6;
                          const lblY =
                            sxStart === sxEnd
                              ? syStart + (uy >= 0 ? -8 : 14)
                              : syStart - uy * 8 + (Math.abs(uy) < 0.35 ? 3.5 : uy > 0 ? -4 : 12);
                          return (
                            <g key={l.id}>
                              <line
                                x1={sxStart}
                                y1={syStart}
                                x2={sxEnd}
                                y2={syEnd}
                                stroke="#EF4444"
                                strokeWidth={2.5}
                              />
                              <polygon
                                points={`${sxEnd},${syEnd} ${sxEnd - ux * 8 + perpX * 4},${syEnd - uy * 8 + perpY * 4} ${sxEnd - ux * 8 - perpX * 4},${syEnd - uy * 8 - perpY * 4}`}
                                fill="#EF4444"
                              />
                              {flowPhase > 0 && (
                                <circle cx={pulseX} cy={pulseY} r={3.5} fill="#FCA5A5" />
                              )}
                              <text
                                x={lblX}
                                y={lblY}
                                textAnchor={textAnchor}
                                fontSize={10}
                                fontWeight={700}
                                className="fill-rose-600 dark:fill-rose-400 font-mono"
                              >
                                {(Math.abs(l.magnitude) * fMult * animationFactor).toFixed(1)} {forceUnit}
                              </text>
                            </g>
                          );
                        }
                        if (l.type === 'distributed') {
                          if (Math.abs(l.startMag) < 1e-4 && Math.abs(l.endMag) < 1e-4) return null;
                          const m = model.members.find((mm) => mm.id === l.memberId);
                          if (!m) return null;
                          const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                          const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                          if (!n1 || !n2) return null;
                          const mLen = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
                          const cos = (n2.x - n1.x) / mLen;
                          const sin = (n2.y - n1.y) / mLen;
                          const { dirX, dirY } = getDistributedArrowVector(l.direction, 1, cos, sin);
                          const sux = dirX;
                          const suy = -dirY; // screen unit arrow direction
                          const perpX = -suy;
                          const perpY = sux;

                          const sx1 = toX(n1.x + l.startRatio * (n2.x - n1.x));
                          const sy1 = toY(n1.y + l.startRatio * (n2.y - n1.y));
                          const sx2 = toX(n1.x + l.endRatio * (n2.x - n1.x));
                          const sy2 = toY(n1.y + l.endRatio * (n2.y - n1.y));

                          const maxAbsQ = Math.max(Math.abs(l.startMag), Math.abs(l.endMag), 1e-4);
                          const maxH = 26;
                          const h1 =
                            (Math.abs(l.startMag) > 1e-4
                              ? Math.max(8, (Math.abs(l.startMag) / maxAbsQ) * maxH)
                              : 0) * animationFactor;
                          const h2 =
                            (Math.abs(l.endMag) > 1e-4
                              ? Math.max(8, (Math.abs(l.endMag) / maxAbsQ) * maxH)
                              : 0) * animationFactor;
                          const sgn1 = l.startMag < 0 ? -1 : 1;
                          const sgn2 = l.endMag < 0 ? -1 : 1;

                          const ox1 = sx1 - sux * sgn1 * h1;
                          const oy1 = sy1 - suy * sgn1 * h1;
                          const ox2 = sx2 - sux * sgn2 * h2;
                          const oy2 = sy2 - suy * sgn2 * h2;
                          const udlArrowCount = 6;
                          const midSign = l.startMag + l.endMag < 0 ? -1 : 1;
                          const outX = -sux * midSign;
                          const outY = -suy * midSign;
                          const lblX = (ox1 + ox2) / 2 + outX * 10;
                          const lblY = (oy1 + oy2) / 2 + outY * 10 + (Math.abs(outY) < 0.35 ? 3.5 : outY > 0 ? 10 : -2);
                          const lblAnchor: 'start' | 'middle' | 'end' =
                            Math.abs(outX) > 0.55 ? (outX > 0 ? 'start' : 'end') : 'middle';

                          return (
                            <g key={l.id}>
                              <polygon
                                points={`${sx1},${sy1} ${ox1},${oy1} ${ox2},${oy2} ${sx2},${sy2}`}
                                fill="#F59E0B"
                                fillOpacity={0.2}
                                stroke="#F59E0B"
                                strokeWidth={1.5}
                              />
                              {Array.from({ length: udlArrowCount }, (_, ai) => {
                                const t = ai / (udlArrowCount - 1);
                                const qAt = l.startMag + t * (l.endMag - l.startMag);
                                if (Math.abs(qAt) <= 1e-4) return null;
                                const sgn = qAt < 0 ? -1 : 1;
                                const ah =
                                  Math.max(8, (Math.abs(qAt) / maxAbsQ) * maxH) * animationFactor;
                                if (ah < 6) return null;
                                const ax = sx1 + t * (sx2 - sx1);
                                const ay = sy1 + t * (sy2 - sy1);
                                const dxA = sux * sgn;
                                const dyA = suy * sgn;
                                const tailX = ax - dxA * ah;
                                const tailY = ay - dyA * ah;
                                const tipX = ax - dxA * 1.5;
                                const tipY = ay - dyA * 1.5;
                                return (
                                  <g key={ai}>
                                    <line
                                      x1={tailX}
                                      y1={tailY}
                                      x2={tipX}
                                      y2={tipY}
                                      stroke="#F59E0B"
                                      strokeWidth={1.25}
                                    />
                                    <polygon
                                      points={`${tipX},${tipY} ${tipX - dxA * 6 + perpX * 3},${tipY - dyA * 6 + perpY * 3} ${tipX - dxA * 6 - perpX * 3},${tipY - dyA * 6 - perpY * 3}`}
                                      fill="#F59E0B"
                                    />
                                  </g>
                                );
                              })}
                              <text
                                x={lblX}
                                y={lblY}
                                textAnchor={lblAnchor}
                                fontSize={10}
                                fontWeight={700}
                                className="fill-amber-600 dark:fill-amber-400 font-mono"
                              >
                                {Math.abs(l.startMag - l.endMag) < 1e-4
                                  ? `q=${((Math.abs(l.startMag) * fMult) / lMult).toFixed(1)} ${forceUnit}/${lengthUnit}`
                                  : `q=${Math.abs(l.startMag)}..${Math.abs(l.endMag)}`}
                              </text>
                            </g>
                          );
                        }
                        if (l.type === 'nodal') {
                          if (Math.abs(l.fx) <= 1e-3 && Math.abs(l.fy) <= 1e-3 && Math.abs(l.mz) <= 1e-3) return null;
                          const node = model.nodes.find((n) => n.id === l.nodeId);
                          if (!node) return null;
                          const nxPos = toX(node.x);
                          const nyPos = toY(node.y);
                          const arrowLen = Math.max(12, (isDense ? 24 : 32) * animationFactor);
                          const tPulse = flowPhase % 1;

                          // Place downward force BELOW node if node is unsupported and has a vertical/upward member directly above (e.g. bottom chord F)
                          const hasMemberAbove = model.members.some((mm) => {
                            const otherId =
                              mm.startNodeId === node.id ? mm.endNodeId : mm.endNodeId === node.id ? mm.startNodeId : '';
                            const other = otherId ? model.nodes.find((nn) => nn.id === otherId) : undefined;
                            return Boolean(other && other.y > node.y + 0.2 && Math.abs(other.x - node.x) < 0.25);
                          });
                          const hasMemberBelow = model.members.some((mm) => {
                            const otherId =
                              mm.startNodeId === node.id ? mm.endNodeId : mm.endNodeId === node.id ? mm.startNodeId : '';
                            const other = otherId ? model.nodes.find((nn) => nn.id === otherId) : undefined;
                            return Boolean(other && other.y < node.y - 0.2 && Math.abs(other.x - node.x) < 0.25);
                          });
                          const pullDownBelow = l.fy < 0 && node.support === 'none' && hasMemberAbove && !hasMemberBelow;

                          const vertLoadsAtSameY = model.loads.filter(
                            (ol) => ol.type === 'nodal' && Math.abs(ol.fy) > 1e-3
                          );
                          const vertIdx = vertLoadsAtSameY.findIndex((ol) => ol.id === l.id);
                          const staggerY =
                            isDense && vertLoadsAtSameY.length > 1 && vertIdx % 2 === 1 ? -11 : 0;

                          const fxStart = l.fx > 0 ? nxPos - arrowLen - 5 : nxPos + arrowLen + 5;
                          const fxEnd = l.fx > 0 ? nxPos - 5 : nxPos + 5;
                          const fyStart = pullDownBelow
                            ? nyPos + 5
                            : l.fy < 0
                              ? nyPos - arrowLen - 5
                              : nyPos + arrowLen + 5;
                          const fyEnd = pullDownBelow
                            ? nyPos + arrowLen + 5
                            : l.fy < 0
                              ? nyPos - 5
                              : nyPos + 5;

                          return (
                            <g key={l.id}>
                              {Math.abs(l.fx) > 1e-3 && (
                                <g>
                                  <line
                                    x1={fxStart}
                                    y1={nyPos}
                                    x2={fxEnd}
                                    y2={nyPos}
                                    stroke="#EF4444"
                                    strokeWidth={2.3}
                                  />
                                  <polygon
                                    points={
                                      l.fx > 0
                                        ? `${fxEnd},${nyPos} ${fxEnd - 8},${nyPos - 4} ${fxEnd - 8},${nyPos + 4}`
                                        : `${fxEnd},${nyPos} ${fxEnd + 8},${nyPos - 4} ${fxEnd + 8},${nyPos + 4}`
                                    }
                                    fill="#EF4444"
                                  />
                                  {flowPhase > 0 && (
                                    <circle
                                      cx={fxStart + (fxEnd - fxStart) * tPulse}
                                      cy={nyPos}
                                      r={3.2}
                                      fill="#FCA5A5"
                                    />
                                  )}
                                  <text
                                    x={l.fx > 0 ? fxStart - 6 : fxStart + 6}
                                    y={nyPos + 3.5}
                                    textAnchor={l.fx > 0 ? 'end' : 'start'}
                                    fontSize={9.5}
                                    fontWeight={700}
                                    className="fill-rose-600 dark:fill-rose-400 font-mono"
                                  >
                                    {(Math.abs(l.fx) * fMult * animationFactor).toFixed(1)} {forceUnit}
                                  </text>
                                </g>
                              )}
                              {Math.abs(l.fy) > 1e-3 && (
                                <g>
                                  <line
                                    x1={nxPos}
                                    y1={fyStart}
                                    x2={nxPos}
                                    y2={fyEnd}
                                    stroke="#EF4444"
                                    strokeWidth={2.3}
                                  />
                                  <polygon
                                    points={
                                      l.fy < 0
                                        ? `${nxPos},${fyEnd} ${nxPos - 4},${fyEnd - 8} ${nxPos + 4},${fyEnd - 8}`
                                        : `${nxPos},${fyEnd} ${nxPos - 4},${fyEnd + 8} ${nxPos + 4},${fyEnd + 8}`
                                    }
                                    fill="#EF4444"
                                  />
                                  {flowPhase > 0 && (
                                    <circle
                                      cx={nxPos}
                                      cy={fyStart + (fyEnd - fyStart) * tPulse}
                                      r={3.2}
                                      fill="#FCA5A5"
                                    />
                                  )}
                                  <text
                                    x={nxPos}
                                    y={
                                      (pullDownBelow
                                        ? fyEnd + 13
                                        : l.fy < 0
                                          ? fyStart - 6
                                          : fyStart + 14) + staggerY
                                    }
                                    textAnchor="middle"
                                    fontSize={9.5}
                                    fontWeight={700}
                                    className="fill-rose-600 dark:fill-rose-400 font-mono"
                                  >
                                    {(Math.abs(l.fy) * fMult * animationFactor).toFixed(1)} {forceUnit}
                                  </text>
                                </g>
                              )}
                              {Math.abs(l.mz) > 1e-3 && (() => {
                                const rArc = 16;
                                const isCw = l.mz < 0;
                                const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
                                const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
                                const xS = nxPos + Math.cos(aStart) * rArc;
                                const yS = nyPos + Math.sin(aStart) * rArc;
                                const xE = nxPos + Math.cos(aEnd) * rArc;
                                const yE = nyPos + Math.sin(aEnd) * rArc;
                                const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
                                const tx = Math.cos(tang);
                                const ty = Math.sin(tang);
                                const pxPerp = -ty;
                                const pyPerp = tx;
                                return (
                                  <g>
                                    <path
                                      d={`M ${xS} ${yS} A ${rArc} ${rArc} 0 1 ${isCw ? 1 : 0} ${xE} ${yE}`}
                                      fill="none"
                                      stroke="#8B5CF6"
                                      strokeWidth={2.2}
                                    />
                                    <polygon
                                      points={`${xE},${yE} ${xE - tx * 7 + pxPerp * 3.8},${yE - ty * 7 + pyPerp * 3.8} ${xE - tx * 7 - pxPerp * 3.8},${yE - ty * 7 - pyPerp * 3.8}`}
                                      fill="#8B5CF6"
                                    />
                                    <text
                                      x={nxPos + rArc + 6}
                                      y={nyPos - 10}
                                      textAnchor="start"
                                      fontSize={9.5}
                                      fontWeight={700}
                                      className="fill-violet-600 dark:fill-violet-400 font-mono"
                                    >
                                      M={(Math.abs(l.mz) * mMult * animationFactor).toFixed(1)} {forceUnit}·{lengthUnit}
                                    </text>
                                  </g>
                                );
                              })()}
                            </g>
                          );
                        }
                        if (l.type === 'moment') {
                          if (Math.abs(l.magnitude) < 1e-4) return null;
                          const m = model.members.find((mm) => mm.id === l.memberId);
                          if (!m) return null;
                          const n1 = model.nodes.find((n) => n.id === m.startNodeId);
                          const n2 = model.nodes.find((n) => n.id === m.endNodeId);
                          if (!n1 || !n2) return null;
                          const mx = toX(n1.x + l.positionRatio * (n2.x - n1.x));
                          const my = toY(n1.y + l.positionRatio * (n2.y - n1.y));
                          const rArc = 16;
                          const isCw = l.magnitude < 0;
                          // SVG coordinates (+y down): increasing angle moves clockwise on screen!
                          const aStart = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
                          const aEnd = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
                          const xS = mx + Math.cos(aStart) * rArc;
                          const yS = my + Math.sin(aStart) * rArc;
                          const xE = mx + Math.cos(aEnd) * rArc;
                          const yE = my + Math.sin(aEnd) * rArc;
                          const tang = isCw ? aEnd + Math.PI / 2 : aEnd - Math.PI / 2;
                          const tx = Math.cos(tang);
                          const ty = Math.sin(tang);
                          const pxPerp = -ty;
                          const pyPerp = tx;
                          const aPulse = aStart + (aEnd - aStart) * (flowPhase % 1);
                          const isVerticalCol = Math.abs(n2.x - n1.x) < 0.25;
                          const placeLeft = isVerticalCol && mx > svgWidth - sidePad - 90;
                          return (
                            <g key={l.id}>
                              <path
                                d={`M ${xS} ${yS} A ${rArc} ${rArc} 0 1 ${isCw ? 1 : 0} ${xE} ${yE}`}
                                fill="none"
                                stroke="#8B5CF6"
                                strokeWidth={2.4}
                                strokeLinecap="round"
                              />
                              <polygon
                                points={`${xE},${yE} ${xE - tx * 8 + pxPerp * 4},${yE - ty * 8 + pyPerp * 4} ${xE - tx * 8 - pxPerp * 4},${yE - ty * 8 - pyPerp * 4}`}
                                fill="#8B5CF6"
                              />
                              {flowPhase > 0 && (
                                <circle
                                  cx={mx + Math.cos(aPulse) * rArc}
                                  cy={my + Math.sin(aPulse) * rArc}
                                  r={3.2}
                                  fill="#C4B5FD"
                                />
                              )}
                              <text
                                x={isVerticalCol ? (placeLeft ? mx - rArc - 6 : mx + rArc + 6) : mx}
                                y={isVerticalCol ? my + 4 : my - rArc - 7}
                                textAnchor={isVerticalCol ? (placeLeft ? 'end' : 'start') : 'middle'}
                                fontSize={10}
                                fontWeight={700}
                                className="fill-violet-600 dark:fill-violet-400 font-mono"
                              >
                                M={(Math.abs(l.magnitude) * mMult * animationFactor).toFixed(1)} {forceUnit}·{lengthUnit} ({isCw ? 'CW' : 'CCW'})
                              </text>
                            </g>
                          );
                        }
                        return null;
                      })}
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}

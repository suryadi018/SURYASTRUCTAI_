import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RotateCcw } from 'lucide-react';
import type { AnalysisResult, StructuralModel } from '../engine/types';
import { getDistributedArrowVector, resolvePointLoadVector } from '../engine/loadVectors';

export type ThreeContourField = 'stress' | 'displacement' | 'moment' | 'shear' | 'axial';

interface ThreeStructuralViewerProps {
  model: StructuralModel;
  result: AnalysisResult;
  contourField: ThreeContourField;
  deformScale: number;
  animationFactor: number;
  sweepProgress?: number;
  phase?: number;
  showLoadsAndReactions?: boolean;
  heightClass?: string;
  isDark: boolean;
}

const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();

const _cBlue = new THREE.Color('#2563eb');
const _cCyan = new THREE.Color('#06b6d4');
const _cGreen = new THREE.Color('#10b981');
const _cAmber = new THREE.Color('#f59e0b');
const _cRed = new THREE.Color('#ef4444');
const _colOut = new THREE.Color();

function getContourColor(t: number): THREE.Color {
  const c = Math.max(0, Math.min(1, t));
  if (c < 0.25) {
    _colOut.lerpColors(_cBlue, _cCyan, c / 0.25);
  } else if (c < 0.5) {
    _colOut.lerpColors(_cCyan, _cGreen, (c - 0.25) / 0.25);
  } else if (c < 0.75) {
    _colOut.lerpColors(_cGreen, _cAmber, (c - 0.5) / 0.25);
  } else {
    _colOut.lerpColors(_cAmber, _cRed, (c - 0.75) / 0.25);
  }
  return _colOut.clone();
}

const FIELD_BADGE_LABELS: Record<ThreeContourField, string> = {
  stress: 'STRESS CONTOUR (σ MPa)',
  displacement: 'DISPLACEMENT (δ mm)',
  moment: 'BENDING MOMENT (M kNm)',
  shear: 'SHEAR FORCE (Q kN)',
  axial: 'AXIAL FORCE (N kN)',
};

export function ThreeStructuralViewer({
  model,
  result,
  contourField,
  deformScale,
  animationFactor,
  sweepProgress = 1,
  phase = 0,
  showLoadsAndReactions = true,
  heightClass = 'h-[380px]',
  isDark,
}: ThreeStructuralViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef({
    model,
    result,
    contourField,
    deformScale,
    animationFactor,
    sweepProgress,
    phase,
    showLoadsAndReactions,
    isDark,
  });
  const requestRenderRef = useRef<(() => void) | null>(null);
  const resetCameraRef = useRef<(() => void) | null>(null);
  const lastModelKeyRef = useRef<string>('');

  propsRef.current = {
    model,
    result,
    contourField,
    deformScale,
    animationFactor,
    sweepProgress,
    phase,
    showLoadsAndReactions,
    isDark,
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 380;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 200);
    camera.position.set(3.5, 2.8, 8.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.autoRotate = false;

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    keyLight.position.set(8, 12, 8);
    keyLight.castShadow = !isSoftwareGl;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-8, 4, -6);
    scene.add(rimLight);

    const gridHelper = new THREE.GridHelper(32, 32, 0x334155, 0x1e293b);
    gridHelper.position.y = -0.6;
    scene.add(gridHelper);

    const structureGroup = new THREE.Group();
    scene.add(structureGroup);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function fitCameraToModel(curModel: StructuralModel) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of curModel.nodes) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
      }
      const sX = Number.isFinite(minX) ? Math.max(2, maxX - minX) : 6;
      const sY = Number.isFinite(minY) ? Math.max(1, maxY - minY) : 2;
      const span = Math.max(sX, sY * 1.28);
      const dist = Math.max(5.8, span * 1.28);
      camera.far = Math.max(280, dist * 6);
      camera.updateProjectionMatrix();
      camera.position.set(dist * 0.32, dist * 0.24, dist);
      controls.target.set(0, 0, 0);
      controls.update();
    }

    resetCameraRef.current = () => {
      fitCameraToModel(propsRef.current.model);
      requestRender();
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      let polls = 0;
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        polls += 1;
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED && polls < 20) {
          frameId = window.setTimeout(poll, 6);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    function addArrow3D(
      originX: number,
      originY: number,
      originZ: number,
      dirX: number,
      dirY: number,
      length: number,
      hexColor: number,
      shaftRadius = 0.032,
      headRadius = 0.085,
      headLen = 0.22
    ) {
      if (length < 0.06) return;
      _dir.set(dirX, dirY, 0).normalize();
      _quat.setFromUnitVectors(_up, _dir);

      const safeHeadLen = Math.min(headLen, length * 0.45);
      const shaftLen = Math.max(0.02, length - safeHeadLen);
      const mat = new THREE.MeshStandardMaterial({
        color: hexColor,
        emissive: hexColor,
        emissiveIntensity: 0.22,
        metalness: 0.3,
        roughness: 0.35,
      });

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLen, 10),
        mat
      );
      shaft.position
        .set(originX, originY, originZ)
        .addScaledVector(_dir, shaftLen * 0.5);
      shaft.quaternion.copy(_quat);
      structureGroup.add(shaft);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(headRadius, safeHeadLen, 12), mat);
      cone.position
        .set(originX, originY, originZ)
        .addScaledVector(_dir, shaftLen + safeHeadLen * 0.5);
      cone.quaternion.copy(_quat);
      structureGroup.add(cone);
    }

    function rebuildSceneGeometry() {
      const {
        model: curModel,
        result: curRes,
        contourField: field,
        deformScale: dScale,
        animationFactor: anim,
        sweepProgress: sweep,
        phase: curPhase,
        showLoadsAndReactions: showLoads,
        isDark: dark,
      } = propsRef.current;

      const modelKey = `${curModel.id}:${curModel.nodes.length}:${curModel.members.length}`;
      if (lastModelKeyRef.current !== modelKey) {
        lastModelKeyRef.current = modelKey;
        fitCameraToModel(curModel);
      }

      // Compute center offset & span
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of curModel.nodes) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
      }
      const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
      const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;
      const spanX = Number.isFinite(minX) ? Math.max(1, maxX - minX) : 6;
      const spanY = Number.isFinite(minY) ? Math.max(0.5, maxY - minY) : 2;
      const span = Math.max(2, spanX, spanY * 1.28);
      const dist = Math.max(5.8, span * 1.28);
      const sizeScale = Math.max(0.85, Math.min(2.1, span / 7.5));
      const clampedSweep = Math.max(0, Math.min(1, sweep));
      const sweepX = minX + spanX * clampedSweep;

      scene.background = new THREE.Color(dark ? 0x070b14 : 0xf1f5f9);
      scene.fog = new THREE.Fog(dark ? 0x070b14 : 0xf1f5f9, dist * 2.2, dist * 5.2);

      keyLight.position.set(span * 0.85, span * 1.35, span * 0.95);
      rimLight.position.set(-span * 0.85, span * 0.5, -span * 0.75);
      gridHelper.scale.setScalar(Math.max(1, (span * 2.4) / 32));
      gridHelper.position.y = (Number.isFinite(minY) ? minY - cy : 0) - 0.55 * sizeScale;

      // Clear previous meshes and dispose resources
      while (structureGroup.children.length > 0) {
        const child = structureGroup.children.pop()!;
        child.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
            obj.geometry?.dispose();
            if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
            else obj.material?.dispose();
          }
        });
      }

      // Undeformed wireframe ghost lines
      for (const m of curModel.members) {
        const n1 = curModel.nodes.find((n) => n.id === m.startNodeId);
        const n2 = curModel.nodes.find((n) => n.id === m.endNodeId);
        if (!n1 || !n2) continue;
        const pts = [
          new THREE.Vector3(n1.x - cx, n1.y - cy, 0),
          new THREE.Vector3(n2.x - cx, n2.y - cy, 0),
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
          color: dark ? 0x475569 : 0x94a3b8,
          transparent: true,
          opacity: 0.55,
        });
        structureGroup.add(new THREE.Line(geo, mat));
      }

      // Normalize deflection visually proportionally to structure span
      const maxDeflM = Math.max(1e-6, curRes.extrema.maxDeflectionMM / 1000);
      const dispBoost = field === 'displacement' ? 1.35 : 1.0;
      const targetDeflWorld = Math.max(0.32, span * 0.05) * (dScale / 40) * dispBoost;
      const visualDeflMultiplier = Math.min(240, targetDeflWorld / maxDeflM) * anim;

      const maxVal =
        field === 'stress'
          ? Math.max(0.01, curRes.extrema.maxStressMPa)
          : field === 'displacement'
            ? Math.max(0.001, curRes.extrema.maxDeflectionMM)
            : field === 'moment'
              ? Math.max(0.01, Math.abs(curRes.extrema.maxM), Math.abs(curRes.extrema.minM))
              : field === 'shear'
                ? Math.max(0.01, Math.abs(curRes.extrema.maxQ), Math.abs(curRes.extrema.minQ))
                : Math.max(0.01, Math.abs(curRes.extrema.maxN), Math.abs(curRes.extrema.minN));

      // 1. Deformed 3D Finite Elements
      const nodeLookup = new Map(curRes.femNodes.map((n) => [n.id, n]));
      for (const el of curRes.femElements) {
        const fn1 = nodeLookup.get(el.startNodeId);
        const fn2 = nodeLookup.get(el.endNodeId);
        if (!fn1 || !fn2) continue;

        const elMidX = (fn1.x + fn2.x) * 0.5;
        const localSweepFactor =
          clampedSweep >= 0.99
            ? 1
            : elMidX <= sweepX
              ? 1
              : Math.max(0.08, 1 - (elMidX - sweepX) / Math.max(0.5, spanX * 0.15));

        const elDeflMult = visualDeflMultiplier * localSweepFactor;

        _vecA.set(
          fn1.x - cx + fn1.dx * elDeflMult,
          fn1.y - cy + fn1.dy * elDeflMult,
          0
        );
        _vecB.set(
          fn2.x - cx + fn2.dx * elDeflMult,
          fn2.y - cy + fn2.dy * elDeflMult,
          0
        );

        _dir.subVectors(_vecB, _vecA);
        const len = _dir.length();
        if (len < 1e-5) continue;
        _mid.addVectors(_vecA, _vecB).multiplyScalar(0.5);
        _dir.normalize();
        _quat.setFromUnitVectors(_up, _dir);

        const metricVal =
          field === 'stress'
            ? el.maxStressMPa
            : field === 'displacement'
              ? el.maxDeflectionMM
              : field === 'moment'
                ? Math.max(Math.abs(el.momentStart), Math.abs(el.momentEnd))
                : field === 'shear'
                  ? Math.max(Math.abs(el.shearStart), Math.abs(el.shearEnd))
                  : Math.max(Math.abs(el.axialStart), Math.abs(el.axialEnd));

        let col: THREE.Color;
        if (field === 'axial') {
          const avgN = (el.axialStart + el.axialEnd) * 0.5;
          const intensity = Math.min(1, (Math.abs(avgN) * anim) / maxVal);
          col =
            Math.abs(avgN) < 1e-3
              ? new THREE.Color('#334155')
              : avgN >= 0
                ? _cCyan.clone().lerp(_cRed, intensity * 0.7)
                : _cBlue.clone().lerp(new THREE.Color('#60a5fa'), intensity * 0.6);
        } else {
          col = getContourColor((metricVal * anim * localSweepFactor) / maxVal);
        }

        const isHotspot =
          field === 'stress' && metricVal / maxVal > 0.72 && anim > 0.35;

        const mat = new THREE.MeshStandardMaterial({
          color: col,
          emissive: isHotspot ? new THREE.Color('#ef4444') : new THREE.Color(0x000000),
          emissiveIntensity: isHotspot ? 0.28 * anim : 0,
          metalness: 0.45,
          roughness: 0.28,
        });

        const baseRadius = (curModel.structureType === 'truss' ? 0.058 : 0.108) * sizeScale;
        const axialThicknessBoost =
          field === 'axial' ? 1 + 0.32 * Math.min(1, (metricVal * anim) / maxVal) : 1;
        const geom = new THREE.BoxGeometry(
          baseRadius * 1.45 * axialThicknessBoost,
          len,
          baseRadius * 1.95 * axialThicknessBoost
        );
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.copy(_mid);
        mesh.quaternion.copy(_quat);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = !isSoftwareGl;
        structureGroup.add(mesh);

        // Axial force flow pulse sphere along element
        if (field === 'axial' && Math.abs(el.axialStart + el.axialEnd) > 0.05) {
          const avgN = (el.axialStart + el.axialEnd) * 0.5;
          const tFlow = avgN >= 0 ? curPhase % 1 : 1 - (curPhase % 1);
          const pulsePos = new THREE.Vector3().lerpVectors(_vecA, _vecB, tFlow);
          const pulseMat = new THREE.MeshStandardMaterial({
            color: avgN >= 0 ? 0xf97316 : 0x38bdf8,
            emissive: avgN >= 0 ? 0xf97316 : 0x38bdf8,
            emissiveIntensity: 0.65,
          });
          const pulse = new THREE.Mesh(
            new THREE.SphereGeometry(0.055 * sizeScale, 10, 10),
            pulseMat
          );
          pulse.position.copy(pulsePos);
          pulse.position.z = 0.14 * sizeScale;
          structureGroup.add(pulse);
        }
      }

      // 2. 3D Internal Force Diagrams / Curtains (Moment M, Shear Q, Axial N)
      if (field === 'moment' || field === 'shear' || field === 'axial') {
        const ribbonAmp =
          curModel.structureType === 'truss'
            ? Math.min(0.45, Math.max(0.18, span * 0.035))
            : Math.min(1.8, Math.max(0.75, span * 0.16));
        const diagramHex =
          field === 'moment' ? 0xef4444 : field === 'shear' ? 0x3b82f6 : 0x0ea5e9;
        const ribbonMat = new THREE.MeshStandardMaterial({
          color: diagramHex,
          emissive: diagramHex,
          emissiveIntensity: 0.18,
          transparent: true,
          opacity: curModel.structureType === 'truss' ? 0.34 : 0.42,
          side: THREE.DoubleSide,
          roughness: 0.4,
        });
        const edgeMat = new THREE.LineBasicMaterial({ color: diagramHex });

        for (const md of curRes.memberDiagrams) {
          if (md.samples.length < 2) continue;
          const dx = md.x2 - md.x1;
          const dy = md.y2 - md.y1;
          const L = Math.hypot(dx, dy) || 1;
          const nx = -dy / L;
          const ny = dx / L;
          const signDir = field === 'moment' ? -1 : 1;

          const visibleSamples = md.samples.filter(
            (s) => s.x <= sweepX + 1e-4 || clampedSweep >= 0.99
          );
          if (visibleSamples.length < 2) continue;

          const positions: number[] = [];
          const edgePts: THREE.Vector3[] = [];
          const zOffset = 0.16 * sizeScale;

          for (let i = 0; i < visibleSamples.length; i++) {
            const s = visibleSamples[i];
            const val = field === 'moment' ? s.M : field === 'shear' ? s.Q : s.N;
            const offset = ((val * anim) / maxVal) * ribbonAmp * signDir;
            const bx = s.x - cx;
            const by = s.y - cy;
            const px = bx + nx * offset;
            const py = by + ny * offset;
            edgePts.push(new THREE.Vector3(px, py, zOffset));

            if (i < visibleSamples.length - 1) {
              const sNext = visibleSamples[i + 1];
              const valNext =
                field === 'moment' ? sNext.M : field === 'shear' ? sNext.Q : sNext.N;
              const offNext = ((valNext * anim) / maxVal) * ribbonAmp * signDir;
              const bx2 = sNext.x - cx;
              const by2 = sNext.y - cy;
              const px2 = bx2 + nx * offNext;
              const py2 = by2 + ny * offNext;

              positions.push(bx, by, zOffset, px, py, zOffset, px2, py2, zOffset);
              positions.push(bx, by, zOffset, px2, py2, zOffset, bx2, by2, zOffset);
            }
          }

          if (positions.length > 0) {
            const quadGeo = new THREE.BufferGeometry();
            quadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            quadGeo.computeVertexNormals();
            structureGroup.add(new THREE.Mesh(quadGeo, ribbonMat));

            const edgeGeo = new THREE.BufferGeometry().setFromPoints(edgePts);
            structureGroup.add(new THREE.Line(edgeGeo, edgeMat));
          }
        }
      }

      // 3. 3D External Loads (P, nodal, q) & Support Reactions (Ry, Rx)
      if (showLoads) {
        const sr = 0.032 * sizeScale;
        const hr = 0.085 * sizeScale;
        const hl = 0.22 * sizeScale;

        for (const rx of curRes.reactions) {
          const sx = rx.x - cx;
          const sy = rx.y - cy;
          if (Math.abs(rx.Ry) > 0.05) {
            const len = Math.min(1.5, 0.55 + Math.abs(rx.Ry) * 0.01) * sizeScale * anim;
            const dirY = rx.Ry >= 0 ? 1 : -1;
            addArrow3D(
              sx,
              sy - 0.34 * sizeScale - (dirY > 0 ? len : 0),
              0,
              0,
              dirY,
              len,
              0x10b981,
              sr,
              hr,
              hl
            );
          }
          if (Math.abs(rx.Rx) > 0.05) {
            const len = Math.min(1.2, 0.45 + Math.abs(rx.Rx) * 0.01) * sizeScale * anim;
            const dirX = rx.Rx >= 0 ? 1 : -1;
            addArrow3D(
              sx - dirX * len - dirX * 0.24 * sizeScale,
              sy,
              0,
              dirX,
              0,
              len,
              0x10b981,
              sr * 0.9,
              hr * 0.85,
              hl * 0.85
            );
          }
        }

        const pRatio = curPhase % 1;
        const pulseLoadMat = new THREE.MeshStandardMaterial({
          color: 0xfca5a5,
          emissive: 0xef4444,
          emissiveIntensity: 0.7,
        });

        const addMoment3D = (
          mx: number,
          my: number,
          mag: number,
          hexColor = 0x8b5cf6,
          emissiveColor = 0x7c3aed
        ) => {
          const isCw = mag < 0;
          const arcRadius = 0.34 * sizeScale * Math.max(0.35, anim);
          const tubeRadius = 0.028 * sizeScale;
          const arcSpan = Math.PI * 1.45;
          const torusGeo = new THREE.TorusGeometry(arcRadius, tubeRadius, 12, 28, arcSpan);
          const momentMat = new THREE.MeshStandardMaterial({
            color: hexColor,
            emissive: emissiveColor,
            emissiveIntensity: 0.38,
            metalness: 0.25,
            roughness: 0.35,
          });
          const mGroup = new THREE.Group();
          const zM = 0.16 * sizeScale;
          mGroup.position.set(mx, my, zM);

          const torus = new THREE.Mesh(torusGeo, momentMat);
          const startAngle = isCw ? Math.PI * 0.85 : -Math.PI * 0.35;
          torus.rotation.z = startAngle;
          if (isCw) {
            torus.scale.y = -1;
          }
          mGroup.add(torus);

          const tipLocalAngle = isCw ? startAngle - arcSpan : startAngle + arcSpan;
          const tipX = Math.cos(tipLocalAngle) * arcRadius;
          const tipY = Math.sin(tipLocalAngle) * arcRadius;
          const tangX = isCw ? Math.sin(tipLocalAngle) : -Math.sin(tipLocalAngle);
          const tangY = isCw ? -Math.cos(tipLocalAngle) : Math.cos(tipLocalAngle);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(hr * 0.85, hl * 0.78, 12), momentMat);
          cone.position.set(tipX, tipY, 0);
          cone.quaternion.setFromUnitVectors(_up, new THREE.Vector3(tangX, tangY, 0).normalize());
          mGroup.add(cone);

          const pulseAngle = isCw
            ? startAngle - arcSpan * pRatio
            : startAngle + arcSpan * pRatio;
          const orbitDot = new THREE.Mesh(
            new THREE.SphereGeometry(0.048 * sizeScale, 10, 10),
            new THREE.MeshStandardMaterial({
              color: 0xddd6fe,
              emissive: 0xa78bfa,
              emissiveIntensity: 0.75,
            })
          );
          orbitDot.position.set(Math.cos(pulseAngle) * arcRadius, Math.sin(pulseAngle) * arcRadius, 0);
          mGroup.add(orbitDot);

          structureGroup.add(mGroup);
        };

        for (const l of curModel.loads) {
          if (l.type === 'point') {
            if (Math.abs(l.magnitude) < 1e-4) continue;
            const m = curModel.members.find((mm) => mm.id === l.memberId);
            if (!m) continue;
            const n1 = curModel.nodes.find((n) => n.id === m.startNodeId);
            const n2 = curModel.nodes.find((n) => n.id === m.endNodeId);
            if (!n1 || !n2) continue;
            const px = n1.x + l.positionRatio * (n2.x - n1.x) - cx;
            const py = n1.y + l.positionRatio * (n2.y - n1.y) - cy;
            const { ux: fx, uy: fy } = resolvePointLoadVector(l.magnitude, l.angleDeg ?? 90);
            const len = (0.72 + Math.min(0.6, Math.abs(l.magnitude) * 0.01)) * sizeScale * anim;
            const gap = 0.15 * sizeScale;
            addArrow3D(px - fx * (len + gap), py - fy * (len + gap), 0, fx, fy, len, 0xef4444, sr, hr, hl);

            const pSphere = new THREE.Mesh(
              new THREE.SphereGeometry(0.055 * sizeScale, 10, 10),
              pulseLoadMat
            );
            pSphere.position.set(
              px - fx * (gap + len * (1 - pRatio)),
              py - fy * (gap + len * (1 - pRatio)),
              0
            );
            structureGroup.add(pSphere);
          } else if (l.type === 'nodal') {
            if (Math.abs(l.fx) <= 1e-3 && Math.abs(l.fy) <= 1e-3 && Math.abs(l.mz) <= 1e-3) continue;
            const nd = curModel.nodes.find((n) => n.id === l.nodeId);
            if (!nd) continue;
            const px = nd.x - cx;
            const py = nd.y - cy;
            const gap = 0.14 * sizeScale;
            if (Math.abs(l.fx) > 1e-3) {
              const dirX = l.fx > 0 ? 1 : -1;
              const len = (0.55 + Math.min(0.6, Math.abs(l.fx) * 0.01)) * sizeScale * anim;
              addArrow3D(px - dirX * (len + gap), py, 0, dirX, 0, len, 0xef4444, sr * 0.9, hr * 0.85, hl * 0.85);

              const pSphere = new THREE.Mesh(
                new THREE.SphereGeometry(0.048 * sizeScale, 10, 10),
                pulseLoadMat
              );
              pSphere.position.set(px - dirX * (gap + len * (1 - pRatio)), py, 0);
              structureGroup.add(pSphere);
            }
            if (Math.abs(l.fy) > 1e-3) {
              const dirY = l.fy > 0 ? 1 : -1;
              const len = (0.55 + Math.min(0.6, Math.abs(l.fy) * 0.01)) * sizeScale * anim;
              const hasMemberAbove = curModel.members.some((mm) => {
                const otherId =
                  mm.startNodeId === nd.id ? mm.endNodeId : mm.endNodeId === nd.id ? mm.startNodeId : '';
                const other = otherId ? curModel.nodes.find((nn) => nn.id === otherId) : undefined;
                return Boolean(other && other.y > nd.y + 0.2 && Math.abs(other.x - nd.x) < 0.25);
              });
              const hasMemberBelow = curModel.members.some((mm) => {
                const otherId =
                  mm.startNodeId === nd.id ? mm.endNodeId : mm.endNodeId === nd.id ? mm.startNodeId : '';
                const other = otherId ? curModel.nodes.find((nn) => nn.id === otherId) : undefined;
                return Boolean(other && other.y < nd.y - 0.2 && Math.abs(other.x - nd.x) < 0.25);
              });
              const pullDownBelow = l.fy < 0 && nd.support === 'none' && hasMemberAbove && !hasMemberBelow;
              const syOrigin = pullDownBelow ? py - gap : py - dirY * (len + gap);
              addArrow3D(
                px,
                syOrigin,
                0,
                0,
                dirY,
                len,
                0xef4444,
                sr * 0.9,
                hr * 0.85,
                hl * 0.85
              );

              const pSphere = new THREE.Mesh(
                new THREE.SphereGeometry(0.048 * sizeScale, 10, 10),
                pulseLoadMat
              );
              pSphere.position.set(px, syOrigin + dirY * len * pRatio, 0);
              structureGroup.add(pSphere);
            }
            if (Math.abs(l.mz) > 1e-3) {
              addMoment3D(px, py, l.mz);
            }
          } else if (l.type === 'moment') {
            if (Math.abs(l.magnitude) < 1e-4) continue;
            const m = curModel.members.find((mm) => mm.id === l.memberId);
            if (!m) continue;
            const n1 = curModel.nodes.find((n) => n.id === m.startNodeId);
            const n2 = curModel.nodes.find((n) => n.id === m.endNodeId);
            if (!n1 || !n2) continue;
            const mx = n1.x + l.positionRatio * (n2.x - n1.x) - cx;
            const my = n1.y + l.positionRatio * (n2.y - n1.y) - cy;
            addMoment3D(mx, my, l.magnitude);
          } else if (l.type === 'distributed') {
            if (Math.abs(l.startMag) < 1e-4 && Math.abs(l.endMag) < 1e-4) continue;
            const m = curModel.members.find((mm) => mm.id === l.memberId);
            if (!m) continue;
            const n1 = curModel.nodes.find((n) => n.id === m.startNodeId);
            const n2 = curModel.nodes.find((n) => n.id === m.endNodeId);
            if (!n1 || !n2) continue;
            const mLen = Math.hypot(n2.x - n1.x, n2.y - n1.y) || 1;
            const cos = (n2.x - n1.x) / mLen;
            const sin = (n2.y - n1.y) / mLen;
            const gap = 0.14 * sizeScale;
            const count = 7;
            for (let ai = 0; ai < count; ai++) {
              const t = ai / (count - 1);
              const r = l.startRatio + t * (l.endRatio - l.startRatio);
              const qVal = l.startMag + t * (l.endMag - l.startMag);
              if (Math.abs(qVal) < 1e-4) continue;
              const { dirX, dirY } = getDistributedArrowVector(l.direction, qVal, cos, sin);
              const ax = n1.x + r * (n2.x - n1.x) - cx;
              const ay = n1.y + r * (n2.y - n1.y) - cy;
              const len = Math.max(0.2, (0.35 + Math.min(0.65, Math.abs(qVal) * 0.03)) * sizeScale * anim);
              addArrow3D(
                ax - dirX * (len + gap),
                ay - dirY * (len + gap),
                0,
                dirX,
                dirY,
                len,
                0xf59e0b,
                0.022 * sizeScale,
                0.062 * sizeScale,
                0.15 * sizeScale
              );
            }
          }
        }
        for (const rx of curRes.reactions) {
          if (Math.abs(rx.Mz) > 0.05) {
            addMoment3D(rx.x - cx, rx.y - cy, rx.Mz, 0x10b981, 0x059669);
          }
        }
      }

      // 4. Sweeping Propagation Front Plane (when sweep < 0.99)
      if (clampedSweep > 0.01 && clampedSweep < 0.99) {
        const ringRad = Math.max(0.45, span * 0.08);
        const ringGeo = new THREE.RingGeometry(ringRad * 0.9, ringRad, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.7,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(sweepX - cx, 0, 0);
        ring.rotation.y = Math.PI / 2;
        structureGroup.add(ring);
      }

      // 5. Composite Support Pedestals (3-part assemblies grounded at nodes)
      const supMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        metalness: 0.75,
        roughness: 0.25,
      });
      const pinMat = new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        metalness: 0.6,
        roughness: 0.2,
      });

      for (const n of curModel.nodes) {
        if (n.support === 'none') continue;
        const supGroup = new THREE.Group();
        supGroup.position.set(n.x - cx, n.y - cy, 0);

        const base = new THREE.Mesh(
          new THREE.BoxGeometry(0.46 * sizeScale, 0.09 * sizeScale, 0.46 * sizeScale),
          supMat
        );
        base.position.y = -0.3 * sizeScale;
        supGroup.add(base);

        if (n.support === 'pin') {
          const cone = new THREE.Mesh(
            new THREE.ConeGeometry(0.16 * sizeScale, 0.24 * sizeScale, 4),
            pinMat
          );
          cone.rotation.y = Math.PI / 4;
          cone.position.y = -0.15 * sizeScale;
          supGroup.add(cone);
        } else if (n.support === 'roller' || n.support === 'roller_x') {
          const cyl = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11 * sizeScale, 0.11 * sizeScale, 0.28 * sizeScale, 16),
            pinMat
          );
          cyl.rotation.x = Math.PI / 2;
          cyl.position.y = -0.15 * sizeScale;
          supGroup.add(cyl);
        } else if (n.support === 'fixed') {
          const block = new THREE.Mesh(
            new THREE.BoxGeometry(0.2 * sizeScale, 0.46 * sizeScale, 0.44 * sizeScale),
            supMat
          );
          block.position.y = -0.02 * sizeScale;
          supGroup.add(block);
        }

        structureGroup.add(supGroup);
      }
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        rebuildSceneGeometry();
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    const onResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 380;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', onResize);

    // Initial render
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      envTex.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    requestRenderRef.current?.();
  }, [
    model,
    result,
    contourField,
    deformScale,
    animationFactor,
    sweepProgress,
    phase,
    showLoadsAndReactions,
    isDark,
  ]);

  return (
    <div
      className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#070B14]`}
    >
      <div
        ref={mountRef}
        className="w-full h-full"
        data-testid="three-structural-canvas"
      />
      <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-slate-900/90 text-slate-100 text-xs font-mono border border-slate-700 pointer-events-none notranslate">
        {`3D ${FIELD_BADGE_LABELS[contourField]} · Drag putar · Scroll zoom`}
      </div>
      <button
        type="button"
        onClick={() => resetCameraRef.current?.()}
        aria-label="Reset Kamera 3D"
        className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 text-slate-100 text-xs font-medium border border-slate-700 transition-colors"
      >
        <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
        Reset Kamera
      </button>
    </div>
  );
}

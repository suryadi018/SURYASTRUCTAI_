import type { DistributedLoad, PointLoad } from './types';

export type DistributedDirection = NonNullable<DistributedLoad['direction']>;
export type PointDirection = NonNullable<PointLoad['direction']>;

/**
 * Global unit force direction (ux, uy) in Cartesian coordinates (+X right, +Y up)
 * for a unit positive intensity of a distributed load.
 */
export function getDistributedUnitVector(
  direction: DistributedLoad['direction'] | undefined,
  memberCos: number,
  memberSin: number
): { ux: number; uy: number } {
  switch (direction) {
    case 'up':
      return { ux: 0, uy: 1 };
    case 'left':
      return { ux: -1, uy: 0 };
    case 'right':
      return { ux: 1, uy: 0 };
    case 'local_perp':
      // Local +x' = (cos, sin), local +y' = (-sin, cos), so pushing along -y' = (sin, -cos)
      return { ux: memberSin, uy: -memberCos };
    case 'down':
    default:
      return { ux: 0, uy: -1 };
  }
}

/**
 * Resolves a distributed load intensity (kN/m) into global force per unit length (qx, qy)
 * and Euler-Bernoulli local element coordinates (qAxial along +x', qPerp along -y').
 */
export function resolveDistributedLoadVector(
  direction: DistributedLoad['direction'] | undefined,
  mag: number,
  memberCos: number,
  memberSin: number
): {
  qx: number;
  qy: number;
  qAxial: number;
  qPerp: number;
  ux: number;
  uy: number;
} {
  const { ux, uy } = getDistributedUnitVector(direction, memberCos, memberSin);
  const qx = mag * ux;
  const qy = mag * uy;
  const qAxial = qx * memberCos + qy * memberSin;
  // Project onto local -y' = (memberSin, -memberCos)
  const qPerp = qx * memberSin - qy * memberCos;
  return { qx, qy, qAxial, qPerp, ux, uy };
}

/**
 * Returns the visual arrow direction (dirX, dirY) in Cartesian math coords (+X right, +Y up)
 * accounting for the sign of intensity qVal.
 */
export function getDistributedArrowVector(
  direction: DistributedLoad['direction'] | undefined,
  qVal: number,
  memberCos: number,
  memberSin: number
): { dirX: number; dirY: number } {
  const { ux, uy } = getDistributedUnitVector(direction, memberCos, memberSin);
  const sgn = qVal < 0 ? -1 : 1;
  return { dirX: ux * sgn, dirY: uy * sgn };
}

/**
 * Converts a PointLoad (magnitude, angleDeg where 0=+X right, 90=-Y down, 180=-X left, -90=+Y up)
 * into global force vector (fx, fy) and normalized visual unit arrow vector (ux, uy) in math coords (+Y up).
 */
export function resolvePointLoadVector(
  magnitude: number,
  angleDeg: number
): { fx: number; fy: number; ux: number; uy: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const fx = magnitude * cosA;
  const fy = -magnitude * sinA;
  const sgn = magnitude < 0 ? -1 : 1;
  return {
    fx,
    fy,
    ux: cosA * sgn,
    uy: -sinA * sgn,
  };
}

/**
 * Converts explicit cardinal PointDirection enum into canonical angleDeg (0=right, 90=down, 180=left, -90=up).
 */
export function angleDegFromDirection(direction?: PointLoad['direction']): number | null {
  switch (direction) {
    case 'right':
      return 0;
    case 'down':
      return 90;
    case 'left':
      return 180;
    case 'up':
      return -90;
    default:
      return null;
  }
}

export function formatDistributedDirectionLabel(direction?: DistributedLoad['direction']): string {
  switch (direction) {
    case 'up':
      return '↑ Ke Atas (+Y)';
    case 'left':
      return '← Ke Kiri (-X)';
    case 'right':
      return '→ Ke Kanan (+X)';
    case 'local_perp':
      return '⊥ Tegak Lurus Batang';
    case 'down':
    default:
      return '↓ Ke Bawah (-Y)';
  }
}

// Deterministic maths for the simulation. The spec lets each JS engine round Math.hypot, sin, cos and atan2
// its own way, and the chain sim is chaotic, so one differing last bit changes a whole run. Everything here
// uses only + - * / and Math.sqrt / floor / abs, which are IEEE-754 exact in every engine.
// Code in src/sim and src/game must use these (test/determinism.test.js checks it).
//
// The sin/cos and atan polynomials and coefficients are from fdlibm (k_sin.c, k_cos.c, s_atan.c):
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved. Permission to use, copy, modify, and
// distribute this software is freely granted, provided that this notice is preserved.

/** Length of (x, y). Unlike Math.hypot it does not guard against overflow; game values never get close. */
export const hyp = (x, y) => Math.sqrt(x * x + y * y);

const PI = 3.141592653589793;
const PIO2 = 1.5707963267948966;
const INV_PIO2 = 0.6366197723675814;
// pi/2 split in two, so that k * PIO2_HI is exact and the reduced angle keeps its precision.
const PIO2_HI = 1.5707963267341256;
const PIO2_LO = 6.077100506506192e-11;

/** sin(r) for |r| <= pi/4. */
function kernelSin(r) {
  const z = r * r;
  const p =
    -1.66666666666666324348e-1 +
    z * (8.33333333332248946124e-3 +
      z * (-1.98412698298579493134e-4 +
        z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10))));
  return r + r * z * p;
}

/** cos(r) for |r| <= pi/4. */
function kernelCos(r) {
  const z = r * r;
  const p =
    4.16666666666666019037e-2 +
    z * (-1.38888888888741095749e-3 +
      z * (2.48015872894767294178e-5 +
        z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11))));
  return 1 - 0.5 * z + z * z * p;
}

/** sin(x + quarter * pi/2). Accurate for angles up to about 1e6 radians. */
function turn(x, quarter) {
  const k = Math.floor(x * INV_PIO2 + 0.5);
  const r = x - k * PIO2_HI - k * PIO2_LO;
  const n = k + quarter;
  switch (n - 4 * Math.floor(n / 4)) {
    case 0:
      return kernelSin(r);
    case 1:
      return kernelCos(r);
    case 2:
      return -kernelSin(r);
    case 3:
      return -kernelCos(r);
    default:
      return NaN; // x is NaN or infinite
  }
}

export const sin = (x) => turn(x, 0);
export const cos = (x) => turn(x, 1);

// atan of 0.5, 1, 1.5 and infinity: the centres of the reduction intervals.
const ATAN_AT = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, PIO2];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
];

/** atan(a) for a >= 0 (Infinity included). */
function atanPos(a) {
  let id = -1;
  let t = a;
  if (a >= 2.4375) {
    id = 3;
    t = -1 / a;
  } else if (a >= 1.1875) {
    id = 2;
    t = (a - 1.5) / (1 + 1.5 * a);
  } else if (a >= 0.6875) {
    id = 1;
    t = (a - 1) / (a + 1);
  } else if (a >= 0.4375) {
    id = 0;
    t = (2 * a - 1) / (2 + a);
  }
  const z = t * t;
  let p = AT[10];
  for (let i = 9; i >= 0; i--) p = AT[i] + z * p;
  const series = t * z * p;
  return id < 0 ? t - series : ATAN_AT[id] + (t - series);
}

/** Same quadrants and signed-zero cases as Math.atan2. */
export function atan2(y, x) {
  if (x !== x || y !== y) return NaN;
  const yNeg = y < 0 || (y === 0 && 1 / y < 0);
  const xNeg = x < 0 || (x === 0 && 1 / x < 0);
  const ay = Math.abs(y);
  const ax = Math.abs(x);
  let a;
  if (ay === 0) a = 0;
  else if (ax === ay) a = PI / 4; // also both infinite
  else a = atanPos(ay / ax);
  if (xNeg) a = PI - a;
  return yNeg ? -a : a;
}

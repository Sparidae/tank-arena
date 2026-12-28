// Pure ES module geometry, PRNG, collision, raycast & FOV utilities for Tank Arena S3.

export function createRng(seed = 1) {
  let s = (Number(seed) >>> 0) || 1;
  function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  rng.range = (min, max) => min + (max - min) * rng();
  rng.int = (min, max) => Math.floor(min + (max - min + 1) * rng());
  return rng;
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function wrapAngle(a) {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r <= 0) r += Math.PI * 2;
  return r - Math.PI;
}

export function angleDiff(from, to) {
  return wrapAngle(to - from);
}

export function distSq(x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return dx * dx + dy * dy;
}

export function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

function arcNormDelta(ang, a0) {
  let d = (ang - a0) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d;
}

function clampAngleToArc(ang, a0, a1) {
  const span = a1 - a0;
  const d = arcNormDelta(ang, a0);
  if (d <= span) return ang;
  return (d - span) <= (Math.PI * 2 - d) ? a1 : a0;
}

function arcClosestCenter(px, py, s) {
  const ang = clampAngleToArc(Math.atan2(py - s.cy, px - s.cx), s.a0, s.a1);
  return { x: s.cx + Math.cos(ang) * s.r, y: s.cy + Math.sin(ang) * s.r, ang };
}

function segmentCircleRoots(x1, y1, x2, y2, cx, cy, r) {
  if (r <= 0) return null;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return null;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sd = Math.sqrt(disc);
  return [(-b - sd) / (2 * a), (-b + sd) / (2 * a)];
}

function segmentArcHit(x1, y1, x2, y2, s) {
  const halfT = (s.thickness || 24) * 0.5;
  const maxR = s.r + halfT;
  if ((x1 < s.cx - maxR && x2 < s.cx - maxR) || (x1 > s.cx + maxR && x2 > s.cx + maxR) ||
      (y1 < s.cy - maxR && y2 < s.cy - maxR) || (y1 > s.cy + maxR && y2 > s.cy + maxR)) {
    return null;
  }

  // Start point already inside thick arc
  const c0 = arcClosestCenter(x1, y1, s);
  if (distSq(x1, y1, c0.x, c0.y) <= halfT * halfT) {
    return { t: 0, x: x1, y: y1, nx: 0, ny: 0 };
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const span = s.a1 - s.a0;
  let best = null;

  const tryCircleBand = (rad, normalSign) => {
    const roots = segmentCircleRoots(x1, y1, x2, y2, s.cx, s.cy, rad);
    if (!roots) return;
    for (let k = 0; k < 2; k++) {
      const t = roots[k];
      if (t < 0 || t > 1 || (best && t >= best.t)) continue;
      const hx = x1 + dx * t;
      const hy = y1 + dy * t;
      const ang = Math.atan2(hy - s.cy, hx - s.cx);
      if (arcNormDelta(ang, s.a0) <= span + 1e-6) {
        best = {
          t,
          x: hx,
          y: hy,
          nx: Math.cos(ang) * normalSign,
          ny: Math.sin(ang) * normalSign,
        };
      }
    }
  };

  tryCircleBand(s.r + halfT, 1);
  if (s.r > halfT + 1e-3) tryCircleBand(s.r - halfT, -1);

  // Round endcaps at a0 and a1
  for (const endAng of [s.a0, s.a1]) {
    const ex = s.cx + Math.cos(endAng) * s.r;
    const ey = s.cy + Math.sin(endAng) * s.r;
    const roots = segmentCircleRoots(x1, y1, x2, y2, ex, ey, halfT);
    if (!roots) continue;
    for (let k = 0; k < 2; k++) {
      const t = roots[k];
      if (t < 0 || t > 1 || (best && t >= best.t)) continue;
      const hx = x1 + dx * t;
      const hy = y1 + dy * t;
      const inv = 1 / Math.max(halfT, 1e-6);
      best = { t, x: hx, y: hy, nx: (hx - ex) * inv, ny: (hy - ey) * inv };
    }
  }

  return best;
}

export function closestPointOnShape(px, py, s) {
  if (s.shape === 'arc') {
    const halfT = (s.thickness || 24) * 0.5;
    const c = arcClosestCenter(px, py, s);
    const dx = px - c.x;
    const dy = py - c.y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= halfT * halfT) return { x: px, y: py };
    const inv = halfT / Math.sqrt(d2);
    return { x: c.x + dx * inv, y: c.y + dy * inv };
  }
  if (s.shape === 'circle') {
    const dx = px - s.cx;
    const dy = py - s.cy;
    const d2 = dx * dx + dy * dy;
    if (d2 <= s.r * s.r) return { x: px, y: py };
    const inv = s.r / Math.sqrt(d2);
    return { x: s.cx + dx * inv, y: s.cy + dy * inv };
  }
  if (s.angle) {
    const cx = s.x + s.w * 0.5;
    const cy = s.y + s.h * 0.5;
    const hw = s.w * 0.5;
    const hh = s.h * 0.5;
    const cos = Math.cos(s.angle);
    const sin = Math.sin(s.angle);
    const dx = px - cx;
    const dy = py - cy;
    const clx = clamp(dx * cos + dy * sin, -hw, hw);
    const cly = clamp(-dx * sin + dy * cos, -hh, hh);
    return { x: cx + clx * cos - cly * sin, y: cy + clx * sin + cly * cos };
  }
  return { x: clamp(px, s.x, s.x + s.w), y: clamp(py, s.y, s.y + s.h) };
}

export function resolveCircleRects(x, y, radius, rects, bounds = null) {
  let cx = x;
  let cy = y;
  let hit = false;

  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    if (rects) {
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.shape === 'arc') {
          const halfT = (r.thickness || 24) * 0.5;
          const c = arcClosestCenter(cx, cy, r);
          const dx = cx - c.x;
          const dy = cy - c.y;
          const minD = radius + halfT;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD) {
            if (d2 < 1e-10) {
              cx = c.x + Math.cos(c.ang) * minD;
              cy = c.y + Math.sin(c.ang) * minD;
            } else {
              const d = Math.sqrt(d2);
              const push = minD - d;
              cx += (dx / d) * push;
              cy += (dy / d) * push;
            }
            hit = true;
            moved = true;
          }
          continue;
        }
        if (r.shape === 'circle') {
          const dx = cx - r.cx;
          const dy = cy - r.cy;
          const minD = radius + r.r;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD) {
            if (d2 < 1e-12) {
              cx = r.cx + minD;
            } else {
              const d = Math.sqrt(d2);
              const push = minD - d;
              cx += (dx / d) * push;
              cy += (dy / d) * push;
            }
            hit = true;
            moved = true;
          }
          continue;
        }

        if (r.angle) {
          const ox = r.x + r.w * 0.5;
          const oy = r.y + r.h * 0.5;
          const hw = r.w * 0.5;
          const hh = r.h * 0.5;
          const cos = Math.cos(r.angle);
          const sin = Math.sin(r.angle);
          const rx = cx - ox;
          const ry = cy - oy;
          let lx = rx * cos + ry * sin;
          let ly = -rx * sin + ry * cos;
          const clx = clamp(lx, -hw, hw);
          const cly = clamp(ly, -hh, hh);
          const ldx = lx - clx;
          const ldy = ly - cly;
          const d2 = ldx * ldx + ldy * ldy;
          if (d2 === 0) {
            const leftPen = lx + hw;
            const rightPen = hw - lx;
            const topPen = ly + hh;
            const bottomPen = hh - ly;
            const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
            if (minPen === leftPen) lx = -hw - radius;
            else if (minPen === rightPen) lx = hw + radius;
            else if (minPen === topPen) ly = -hh - radius;
            else ly = hh + radius;
            cx = ox + lx * cos - ly * sin;
            cy = oy + lx * sin + ly * cos;
            hit = true;
            moved = true;
          } else if (d2 < radius * radius) {
            const d = Math.sqrt(d2);
            const overlap = radius - d;
            lx += (ldx / d) * overlap;
            ly += (ldy / d) * overlap;
            cx = ox + lx * cos - ly * sin;
            cy = oy + lx * sin + ly * cos;
            hit = true;
            moved = true;
          }
          continue;
        }

        const minX = r.x;
        const maxX = r.x + r.w;
        const minY = r.y;
        const maxY = r.y + r.h;
        const closestX = clamp(cx, minX, maxX);
        const closestY = clamp(cy, minY, maxY);
        const dx = cx - closestX;
        const dy = cy - closestY;
        const d2 = dx * dx + dy * dy;

        if (d2 === 0) {
          // Center is inside the rectangle; push out along shortest axis.
          const leftPen = cx - minX;
          const rightPen = maxX - cx;
          const topPen = cy - minY;
          const bottomPen = maxY - cy;
          const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
          if (minPen === leftPen) cx = minX - radius;
          else if (minPen === rightPen) cx = maxX + radius;
          else if (minPen === topPen) cy = minY - radius;
          else cy = maxY + radius;
          hit = true;
          moved = true;
        } else if (d2 < radius * radius) {
          const d = Math.sqrt(d2);
          const overlap = radius - d;
          cx += (dx / d) * overlap;
          cy += (dy / d) * overlap;
          hit = true;
          moved = true;
        }
      }
    }

    if (bounds) {
      const clampedX = clamp(cx, radius, bounds.width - radius);
      const clampedY = clamp(cy, radius, bounds.height - radius);
      if (clampedX !== cx || clampedY !== cy) {
        cx = clampedX;
        cy = clampedY;
        hit = true;
        moved = true;
      }
    }

    if (!moved) break;
  }

  return { x: cx, y: cy, hit };
}

function segmentAabbHit(x1, y1, x2, y2, minX, maxX, minY, maxY) {
  if ((x1 < minX && x2 < minX) || (x1 > maxX && x2 > maxX) ||
      (y1 < minY && y2 < minY) || (y1 > maxY && y2 > maxY)) {
    return null;
  }
  if (x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY) {
    return { t: 0, x: x1, y: y1, nx: 0, ny: 0 };
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;
  let nx = 0;
  let ny = 0;

  if (Math.abs(dx) < 1e-9) {
    if (x1 < minX || x1 > maxX) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - x1) * invD;
    let t2 = (maxX - x1) * invD;
    let n = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = n;
      ny = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-9) {
    if (y1 < minY || y1 > maxY) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (minY - y1) * invD;
    let t2 = (maxY - y1) * invD;
    let n = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = 0;
      ny = n;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (tMin < 0 || tMin > 1) return null;
  return { t: tMin, x: x1 + dx * tMin, y: y1 + dy * tMin, nx, ny };
}

export function segmentRectHit(x1, y1, x2, y2, rect) {
  if (rect.shape === 'arc') {
    return segmentArcHit(x1, y1, x2, y2, rect);
  }
  if (rect.shape === 'circle') {
    const h = segmentCircleHit(x1, y1, x2, y2, rect.cx, rect.cy, rect.r);
    if (!h) return null;
    if (h.t === 0 || rect.r < 1e-9) return { t: h.t, x: h.x, y: h.y, nx: 0, ny: 0 };
    return { t: h.t, x: h.x, y: h.y, nx: (h.x - rect.cx) / rect.r, ny: (h.y - rect.cy) / rect.r };
  }
  if (rect.angle) {
    const ox = rect.x + rect.w * 0.5;
    const oy = rect.y + rect.h * 0.5;
    const hw = rect.w * 0.5;
    const hh = rect.h * 0.5;
    const cos = Math.cos(rect.angle);
    const sin = Math.sin(rect.angle);
    const dx1 = x1 - ox;
    const dy1 = y1 - oy;
    const dx2 = x2 - ox;
    const dy2 = y2 - oy;
    const lx1 = dx1 * cos + dy1 * sin;
    const ly1 = -dx1 * sin + dy1 * cos;
    const lx2 = dx2 * cos + dy2 * sin;
    const ly2 = -dx2 * sin + dy2 * cos;
    const h = segmentAabbHit(lx1, ly1, lx2, ly2, -hw, hw, -hh, hh);
    if (!h) return null;
    return {
      t: h.t,
      x: ox + h.x * cos - h.y * sin,
      y: oy + h.x * sin + h.y * cos,
      nx: h.nx * cos - h.ny * sin,
      ny: h.nx * sin + h.ny * cos,
    };
  }
  return segmentAabbHit(x1, y1, x2, y2, rect.x, rect.x + rect.w, rect.y, rect.y + rect.h);
}

export function segmentCircleHit(x1, y1, x2, y2, cx, cy, r) {
  const fx = x1 - cx;
  const fy = y1 - cy;
  const r2 = r * r;

  if (fx * fx + fy * fy <= r2) {
    return { t: 0, x: x1, y: y1 };
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return null;

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r2;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  if (t1 >= 0 && t1 <= 1) {
    return { t: t1, x: x1 + dx * t1, y: y1 + dy * t1 };
  }
  const t2 = (-b + sqrtDisc) / (2 * a);
  if (t2 >= 0 && t2 <= 1) {
    return { t: t2, x: x1 + dx * t2, y: y1 + dy * t2 };
  }
  return null;
}

// Returns earliest intersection with circle perimeter (entering OR exiting).
// Used for Gibraltar Dome: shots fully inside stay unimpeded; shots crossing in or out are blocked.
export function segmentCircleBoundaryHit(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return null;

  const fx = x1 - cx;
  const fy = y1 - cy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * a);
  const t2 = (-b + sqrtDisc) / (2 * a);

  let best = null;
  if (t1 >= 0 && t1 <= 1) best = t1;
  else if (t2 >= 0 && t2 <= 1) best = t2;

  if (best === null) return null;
  return { t: best, x: x1 + dx * best, y: y1 + dy * best };
}

export function segmentSegmentHit(x1, y1, x2, y2, x3, y3, x4, y4) {
  const dx1 = x2 - x1;
  const dy1 = y2 - y1;
  const dx2 = x4 - x3;
  const dy2 = y4 - y3;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;

  const qpx = x3 - x1;
  const qpy = y3 - y1;
  const t = (qpx * dy2 - qpy * dx2) / denom;
  const u = (qpx * dy1 - qpy * dx1) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { t, u, x: x1 + dx1 * t, y: y1 + dy1 * t };
  }
  return null;
}

const SMOKE_INNER_VISIBILITY = 48;
const INFINITE_RAY_FALLBACK = 4000;

function rayBoundsDist(ox, oy, cos, sin, bounds) {
  let best = Infinity;
  if (Math.abs(cos) > 1e-9) {
    const tx = cos > 0 ? (bounds.width - ox) / cos : -ox / cos;
    if (tx >= 0 && tx < best) best = tx;
  }
  if (Math.abs(sin) > 1e-9) {
    const ty = sin > 0 ? (bounds.height - oy) / sin : -oy / sin;
    if (ty >= 0 && ty < best) best = ty;
  }
  return Number.isFinite(best) ? best : INFINITE_RAY_FALLBACK;
}

export function raycast(ox, oy, angle, maxDist, walls = [], smokeFields = [], bounds = null) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let bestT = 1;
  let hit = false;
  let effectiveMax;

  if (bounds && bounds.width > 0 && bounds.height > 0) {
    const bDist = rayBoundsDist(ox, oy, cos, sin, bounds);
    if (Number.isFinite(maxDist)) {
      if (bDist < maxDist) {
        effectiveMax = bDist;
        hit = true;
      } else {
        effectiveMax = maxDist;
      }
    } else {
      effectiveMax = bDist;
      hit = true;
    }
  } else {
    effectiveMax = Number.isFinite(maxDist) ? maxDist : INFINITE_RAY_FALLBACK;
  }

  // If standing inside smoke, visibility is severely shortened.
  if (smokeFields && smokeFields.length > 0) {
    for (let i = 0; i < smokeFields.length; i++) {
      const s = smokeFields[i];
      const sr = s.radius ?? s.r ?? 0;
      if (sr <= 0) continue;
      if (distSq(ox, oy, s.x, s.y) < sr * sr) {
        if (effectiveMax > SMOKE_INNER_VISIBILITY) {
          effectiveMax = SMOKE_INNER_VISIBILITY;
          hit = true;
        }
      }
    }
  }

  const ex = ox + cos * effectiveMax;
  const ey = oy + sin * effectiveMax;

  if (walls) {
    for (let i = 0; i < walls.length; i++) {
      const h = segmentRectHit(ox, oy, ex, ey, walls[i]);
      if (h && h.t < bestT) {
        bestT = h.t;
        hit = true;
      }
    }
  }

  if (smokeFields && smokeFields.length > 0) {
    for (let i = 0; i < smokeFields.length; i++) {
      const s = smokeFields[i];
      const sr = s.radius ?? s.r ?? 0;
      if (sr <= 0) continue;
      if (distSq(ox, oy, s.x, s.y) < sr * sr) continue; // already clamped above
      const h = segmentCircleHit(ox, oy, ex, ey, s.x, s.y, sr);
      if (h && h.t < bestT) {
        bestT = h.t;
        hit = true;
      }
    }
  }

  const d = effectiveMax * bestT;
  return {
    dist: d,
    x: ox + cos * d,
    y: oy + sin * d,
    hit,
  };
}

export function hasLineOfSight(x1, y1, x2, y2, walls = [], smokeFields = []) {
  if (walls) {
    for (let i = 0; i < walls.length; i++) {
      if (segmentRectHit(x1, y1, x2, y2, walls[i])) return false;
    }
  }

  if (smokeFields && smokeFields.length > 0) {
    const segDist = dist(x1, y1, x2, y2);
    for (let i = 0; i < smokeFields.length; i++) {
      const s = smokeFields[i];
      const sr = s.radius ?? s.r ?? 0;
      if (sr <= 0) continue;
      if (segmentCircleHit(x1, y1, x2, y2, s.x, s.y, sr)) {
        if (segDist > SMOKE_INNER_VISIBILITY) return false;
      }
    }
  }

  return true;
}

export function isInFov(originX, originY, originAngle, targetX, targetY, fovDeg, maxRange) {
  const dx = targetX - originX;
  const dy = targetY - originY;
  const d2 = dx * dx + dy * dy;
  if (maxRange !== undefined && maxRange !== null && Number.isFinite(maxRange)) {
    if (d2 > maxRange * maxRange) return false;
  }
  if (d2 < 1e-6) return true;
  if (fovDeg >= 360) return true;
  const halfRad = ((fovDeg * Math.PI) / 180) * 0.5;
  const ang = Math.atan2(dy, dx);
  return Math.abs(angleDiff(originAngle, ang)) <= halfRad;
}

export function computeFovPolygon(
  ox,
  oy,
  angle,
  fovDeg,
  maxRange,
  walls = [],
  smokeFields = [],
  rays = 72,
  bounds = null
) {
  const pts = [];
  const fullCircle = fovDeg >= 359.9;
  if (!fullCircle) {
    pts.push({ x: ox, y: oy });
  }
  const halfRad = ((fovDeg * Math.PI) / 180) * 0.5;
  const start = angle - halfRad;
  const span = fullCircle ? Math.PI * 2 : halfRad * 2;
  const count = Math.max(8, rays | 0);
  const steps = fullCircle ? count : count;

  for (let i = 0; i <= steps; i++) {
    if (fullCircle && i === steps) break;
    const a = start + (span * i) / steps;
    const hit = raycast(ox, oy, a, maxRange, walls, smokeFields, bounds);
    pts.push({ x: hit.x, y: hit.y });
  }
  return pts;
}

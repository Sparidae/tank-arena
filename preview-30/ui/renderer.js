import { computeFovPolygon, createRng, segmentRectHit } from '../engine/geometry.js';
import { HEROES } from '../config/heroes.js';
import { WEAPONS } from '../config/weapons.js';

// Exact Tank Arena S2 5-tone pixel palettes: [deep, shadow, base, light, shine]
const PALETTES = [
  ['#163569', '#205ab7', '#238dff', '#57ccff', '#c2f5ff'], // 0: Blue
  ['#762339', '#ba3635', '#f6553d', '#ff8662', '#ffdec1'], // 1: Red
  ['#3b1866', '#6b21a8', '#a855f7', '#d8b4fe', '#f3e8ff'], // 2: Wraith Void
  ['#6b4407', '#a16207', '#eab308', '#fde047', '#fef9c3'], // 3: Gold / Amped
];

const INK = '#111921';
const PAD = 32;

const SIDE_META = [
  {
    pal: PALETTES[0],
    main: '#57ccff',
    factionBase: '#38b6ff',
    factionBright: '#59baff',
    factionHighlight: '#c2f5ff',
    factionDeep: '#134e7e',
    fovFill: 'rgba(87, 204, 255, 0.13)',
    fovEdge: 'rgba(194, 245, 255, 0.34)',
  },
  {
    pal: PALETTES[1],
    main: '#ff8662',
    factionBase: '#ff5e47',
    factionBright: '#ff795e',
    factionHighlight: '#ffdec1',
    factionDeep: '#8c1d18',
    fovFill: 'rgba(255, 134, 98, 0.13)',
    fovEdge: 'rgba(255, 222, 193, 0.34)',
  },
];

const FALLBACK_HERO = {
  id: 'default',
  name: 'TANK',
  color: '#94a3b8',
  accent: '#cbd5e1',
  palette: ['#334155', '#475569', '#64748b', '#94a3b8', '#cbd5e1'],
};
const FALLBACK_WEAPON = { id: 'hemlok', shortName: '赫姆洛克', color: '#38bdf8', baseSpreadDeg: 0.25, spreadDeg: 0.5, tracerLen: 28 };

function rect(c, x, y, w, h, color) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

function getHero(tank) {
  const id = tank?.heroId ?? tank?.hero;
  return (id && HEROES && HEROES[id]) ? HEROES[id] : FALLBACK_HERO;
}

function getWeaponId(tank) {
  if (!tank) return 'hemlok';
  if (typeof tank.activeWeapon === 'string') return tank.activeWeapon;
  if (Array.isArray(tank.weapons)) {
    const idx = tank.weaponSlot ?? tank.activeSlot ?? 0;
    const entry = tank.weapons[idx];
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry.id === 'string') return entry.id;
  }
  return tank.weaponId ?? 'hemlok';
}

function getWeapon(id) {
  return (id && WEAPONS && WEAPONS[id]) ? WEAPONS[id] : FALLBACK_WEAPON;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function ensureClosedFovPoly(ox, oy, pts) {
  if (!pts || pts.length < 2) return [];
  const first = pts[0];
  const dx = first.x - ox;
  const dy = first.y - oy;
  if (dx * dx + dy * dy > 4) {
    return [{ x: ox, y: oy }, ...pts];
  }
  return pts;
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function circleInPolygon(x, y, r, poly) {
  if (!poly || poly.length < 3) return false;
  if (pointInPolygon(x, y, poly)) return true;
  const d = r * 0.72;
  return (
    pointInPolygon(x + d, y, poly) ||
    pointInPolygon(x - d, y, poly) ||
    pointInPolygon(x, y + d, poly) ||
    pointInPolygon(x, y - d, poly)
  );
}

function getSmokeFields(state) {
  if (!state?.fields) return [];
  return state.fields.filter((f) => (f.kind ?? f.type) === 'smoke');
}

function getTankRadius(tank, state) {
  return tank?.radius ?? state?.rules?.tankRadius ?? 19;
}

function getTankMaxHp(tank, state) {
  return tank?.maxHp ?? state?.rules?.vitals?.maxHp ?? 100;
}

function getTankMaxShield(tank, state) {
  return tank?.maxShield ?? state?.rules?.vitals?.maxShield ?? 75;
}

function getTankShieldCell(state) {
  return state?.rules?.vitals?.shieldCellSize ?? 25;
}

function getFovParams(state) {
  const vision = state?.rules?.vision;
  return {
    fovDeg: vision?.fovDeg ?? 115,
    maxRange: vision?.maxRange ?? Infinity,
  };
}

// ============================================================================
// Offscreen S2-Style 2px Pixel-Art Terrain Builder (dock + steel walls + crates)
// ============================================================================
// The deck has no outlines. Only physical obstacles cast a shadow or have a bright rim.
function paintTerminal(c, map) {
  const { width: w, height: h } = map;
  c.save();
  c.setTransform(.5, 0, 0, .5, PAD / 2, PAD / 2);

  rect(c, -PAD, -PAD, w + PAD * 2, h + PAD * 2, '#111b28');
  rect(c, -10, -10, w + 20, h + 20, '#52647a');
  const deck = c.createLinearGradient(0, 0, w, 0);
  deck.addColorStop(0, '#243c53');
  deck.addColorStop(.23, '#233141');
  deck.addColorStop(.77, '#233141');
  deck.addColorStop(1, '#3c3441');
  rect(c, 0, 0, w, h, deck);

  const tiles = {
    gantry: '#363943', rail: '#373843', control: '#28404e',
    repair: '#393c42', lock: '#243e50', filter: '#253e46', hub: '#334254',
  };
  for (const floor of map.floors) {
    rect(c, floor.x, floor.y, floor.w, floor.h, tiles[floor.kind]);
  }

  // Four open arcs mark mid without drawing a closed line across a lane.
  c.lineWidth = 8;
  c.strokeStyle = '#49586b';
  for (let i = 0; i < 4; ++i) {
    const a = i * Math.PI / 2;
    c.beginPath();
    c.arc(w / 2, h / 2, 136, a + .23, a + Math.PI / 2 - .23);
    c.stroke();
  }

  // Simple, continuous silhouettes where the pieces of an L wall meet.
  for (const {x, y, w: a, h: b} of map.walls) {
    rect(c, x - 2, y + 6, a + 8, b + 6, '#0a121d8f');
    rect(c, x - 3, y - 3, a + 6, b + 6, '#0f1925');
  }
  for (const {x, y, w: a, h: b, kind} of map.walls) {
    rect(c, x, y, a, b, '#566e86');
    rect(c, x, y, a, b - 8, kind ? '#90a6ba' : '#9fb4c8');
    rect(c, x, y, a, 4, '#c1d1dc');
    if (!kind) continue;

    // Low contrast roof marks sit inside the same solid footprint as a wall.
    const length = Math.max(a, b), depth = Math.min(a, b) - 8;
    const mark = '#617d95';
    c.save();
    c.translate(x + a / 2, y + b / 2 - 4);
    if (b > a) c.rotate(Math.PI / 2);
    if (kind === 'turbine') {
      const r = depth * .37;
      c.fillStyle = mark;
      c.beginPath();
      c.arc(0, 0, r, 0, 2 * Math.PI);
      c.fill();
      c.fillStyle = '#a7bbcc';
      for (let i = 0; i < 4; ++i) {
        c.beginPath();
        c.moveTo(-r * .16, -r * .22);
        c.lineTo(-r * .07, -r * .84);
        c.quadraticCurveTo(r * .52, -r * .8, r * .55, -r * .54);
        c.lineTo(r * .11, -r * .2);
        c.closePath();
        c.fill();
        c.rotate(Math.PI / 2);
      }
    } else if (kind === 'cargo') {
      for (const offset of [-.3, 0, .3]) {
        rect(c, Math.round(offset * length) - 4, 12 - depth / 2, 8, depth - 24, '#748da3');
      }
    } else if (kind === 'wagon') {
      for (const side of [-1, 1]) {
        rect(c, side * (length / 2 - 24) - 8, -depth / 2 + 14, 16, depth - 28, mark);
      }
      rect(c, -length * .2, -8, length * .4, 16, '#748da3');
    } else if (kind === 'workbench') {
      // Open-ended spanner on the repair bench.
      c.lineWidth = 12;
      c.strokeStyle = mark;
      c.beginPath();
      c.arc(-44, 0, 18, -2.25, 2.25);
      c.stroke();
      rect(c, -26, -7, 66, 14, mark);
      c.beginPath();
      c.arc(48, 0, 12, 0, 2 * Math.PI);
      c.stroke();
    } else if (kind === 'bollard') {
      c.fillStyle = mark;
      c.beginPath();
      c.arc(0, 0, 20, 0, 2 * Math.PI);
      c.fill();
    }
    c.restore();
  }

  for (const { x, y, w: a, h: b, kind } of map.covers) {
    const length = Math.max(a, b), depth = Math.min(a, b);
    c.save();
    c.translate(x + a / 2, y + b / 2);
    if (b > a) c.rotate(-Math.PI / 2);
    c.translate(-length / 2, -depth / 2);
    if (kind === 'rail') {
      // The floor is visible through a rail. Both longitudinal edges pass bullets.
      for (const v of [2, depth - 8]) {
        rect(c, 0, v - 2, length, 10, '#111d29');
        rect(c, 0, v, length, 6, '#d8dbcd');
      }
      for (const px of [0, length - 14]) {
        rect(c, px - 2, -2, 18, depth + 4, '#12202d');
        rect(c, px, 0, 14, depth, '#dfdfca');
        rect(c, px, depth - 8, 14, 8, '#8898a5');
      }
    } else {
      // The only yellow stripe pattern in the level is the crouch cover.
      rect(c, -3, -3, length + 6, depth + 6, '#111b28');
      rect(c, 0, 0, length, depth, '#ba8234');
      rect(c, 0, 0, length, depth - 5, '#f1bd56');
      c.beginPath();
      c.rect(8, 0, length - 16, depth - 5);
      c.clip();
      c.beginPath();
      for (let u = 0; u < length; u += 34) {
        c.moveTo(u, depth - 5);
        c.lineTo(u + depth * .62, 0);
      }
      c.strokeStyle = '#3d3833';
      c.lineWidth = 12;
      c.stroke();
    }
    c.restore();
  }
  c.restore();
}

function paintHammond(c, map) {
  const { width: w, height: h } = map;
  const cx = map.cx ?? w / 2;
  const cy = map.cy ?? h / 2;
  const sc = map.scale ?? 0.68;
  const hx = (rx) => cx + rx * sc;
  const hy = (ry) => cy - ry * sc;
  const hs = (hu) => hu * sc;

  c.save();
  c.setTransform(0.5, 0, 0, 0.5, PAD / 2, PAD / 2);

  // 1. Outer border frame
  rect(c, -PAD, -PAD, w + PAD * 2, h + PAD * 2, '#0c151d');
  rect(c, -10, -10, w + 20, h + 20, '#5a7288');

  c.save();
  c.beginPath();
  c.rect(0, 0, w, h);
  c.clip();

  // 2. Olympus manicured twilight grass valley + natural circular contours
  const turf = c.createRadialGradient(cx, cy, hs(1500), cx, cy, hs(3300));
  turf.addColorStop(0, '#2a473e');
  turf.addColorStop(0.62, '#1f3731');
  turf.addColorStop(1, '#152524');
  rect(c, 0, 0, w, h, turf);

  c.strokeStyle = 'rgba(130, 194, 174, 0.10)';
  c.lineWidth = 4;
  for (const rHu of [2450, 2720, 2980]) {
    c.beginPath();
    c.arc(cx, cy, hs(rHu), 0, Math.PI * 2);
    c.stroke();
  }

  // 3. Outer Circular Promenade & Approach Plaza ("哈蒙德外部一圈")
  // Subtle Blue/Red west-east spawn plaza decks outside the circular promenade
  const westDeck = c.createLinearGradient(0, 0, hx(-2250), 0);
  westDeck.addColorStop(0, '#213649');
  westDeck.addColorStop(1, '#2a3744');
  c.fillStyle = westDeck;
  c.fillRect(0, hy(1100), hx(-2250), hs(2200));

  const eastDeck = c.createLinearGradient(hx(2250), 0, w, 0);
  eastDeck.addColorStop(0, '#2a3744');
  eastDeck.addColorStop(1, '#392c38');
  c.fillStyle = eastDeck;
  c.fillRect(hx(2250), hy(1100), w - hx(2250), hs(2200));

  // Main concentric Olympus concrete circular ring around Hammond Labs (R = 2560 HU)
  c.fillStyle = '#2d3946';
  c.beginPath();
  c.arc(cx, hy(80), hs(2540), 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#536c82';
  c.lineWidth = 7;
  c.stroke();

  // Stepped inner outer-ring terrace (R = 2160 HU) + radial expansion joints
  c.fillStyle = '#273340';
  c.beginPath();
  c.arc(cx, hy(80), hs(2160), 0, Math.PI * 2);
  c.fill();

  c.save();
  c.beginPath();
  c.arc(cx, hy(80), hs(2535), 0, Math.PI * 2);
  c.arc(cx, hy(142), hs(1529), 0, Math.PI * 2, true);
  c.clip();
  c.strokeStyle = 'rgba(182, 212, 234, 0.085)';
  c.lineWidth = 4;
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12;
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * hs(1500), hy(80) + Math.sin(a) * hs(1500));
    c.lineTo(cx + Math.cos(a) * hs(2540), hy(80) + Math.sin(a) * hs(2540));
    c.stroke();
  }
  c.strokeStyle = 'rgba(182, 212, 234, 0.14)';
  c.beginPath();
  c.arc(cx, hy(80), hs(2160), 0, Math.PI * 2);
  c.stroke();
  c.restore();

  // 4. Iconic Olympus Outer Water Channels & South Reflecting Cove + Footbridge (from 3D slice!)
  // NW & NE curved water moat bands flanking Waterfall approach
  for (const [a0, a1] of [[-Math.PI * 0.80, -Math.PI * 0.64], [-Math.PI * 0.36, -Math.PI * 0.20]]) {
    c.save();
    c.beginPath();
    c.arc(cx, hy(142), hs(2560), a0, a1);
    c.arc(cx, hy(142), hs(2320), a1, a0, true);
    c.closePath();
    c.fillStyle = '#1b5a78';
    c.fill();
    c.strokeStyle = '#53bee3';
    c.lineWidth = 5;
    c.stroke();
    c.restore();
  }

  // North Waterfall approach walkway straight into North Vestibule
  rect(c, hx(-310), 0, hs(620), hy(1940), '#324150');
  rect(c, hx(-240), 0, 8, hy(1950), '#e8683299');
  rect(c, hx(240) - 8, 0, 8, hy(1950), '#e8683299');

  // South Iconic Curved Turquoise Reflecting Pool (exact from lower slice ry = -2050..-2400!)
  c.save();
  c.beginPath();
  c.arc(cx, hy(-340), hs(2050), Math.PI * 0.34, Math.PI * 0.66);
  c.arc(cx, hy(-340), hs(1780), Math.PI * 0.66, Math.PI * 0.34, true);
  c.closePath();
  c.fillStyle = '#1a5f80';
  c.fill();
  c.strokeStyle = '#55c4e8';
  c.lineWidth = 6;
  c.stroke();
  c.restore();

  // Straight South Overlook Footbridge (extending south from the Front Portico!)
  rect(c, hx(-220), hy(-1930), hs(440), h - hy(-1930), '#354555');
  rect(c, hx(-220), hy(-1930), 8, h - hy(-1930), '#8aa5bc');
  rect(c, hx(220) - 8, hy(-1930), 8, h - hy(-1930), '#8aa5bc');
  rect(c, hx(-150), hy(-1940), 8, h - hy(-1940), '#e86832aa');
  rect(c, hx(150) - 8, hy(-1940), 8, h - hy(-1940), '#e86832aa');

  // 5. HAMMOND LABS TRUE INTERIOR FLOORPLAN (exact zones from hammond_walkable_floors.png!)
  // 5a. Main Floor (-6120): North Semi-Circular Glass Rotunda + West/East Wings + South Portico
  c.save();
  c.beginPath();
  // North semi-circle (R = 1529 around (0, 142))
  c.arc(cx, hy(142), hs(1529), Math.PI, 0);
  // North vestibule
  c.rect(hx(-335), hy(1950), hs(670), hs(340));
  // West & East rounded protruding wings
  c.rect(hx(-2280), hy(727), hs(4560), hs(1407));
  // South sweeping curved lower corners + front portico
  c.arc(hx(-940), hy(-680), hs(780), Math.PI * 0.5, Math.PI);
  c.arc(hx(940), hy(-680), hs(780), 0, Math.PI * 0.5);
  c.rect(hx(-940), hy(-680), hs(1880), hs(780));
  c.rect(hx(-305), hy(-1410), hs(610), hs(520));
  c.fillStyle = '#313f4f';
  c.fill();
  c.clip();

  // Crisp 80px futuristic Olympus white-slate laboratory floor grid
  c.strokeStyle = 'rgba(195, 222, 242, 0.08)';
  c.lineWidth = 3;
  for (let x = hx(-2320); x <= hx(2320); x += 80) {
    c.beginPath(); c.moveTo(x, hy(2000)); c.lineTo(x, hy(-1960)); c.stroke();
  }
  for (let y = hy(2000); y <= hy(-1960); y += 80) {
    c.beginPath(); c.moveTo(hx(-2320), y); c.lineTo(hx(2320), y); c.stroke();
  }

  // North Rotunda inner circular deck + signature Hammond vermilion-orange floor guide ring
  c.fillStyle = '#374759';
  c.beginPath();
  c.arc(cx, hy(242), hs(1019), Math.PI, 0);
  c.closePath();
  c.fill();

  c.strokeStyle = '#e86832cc';
  c.lineWidth = 9;
  c.beginPath();
  c.arc(cx, hy(790), hs(315), 0, Math.PI * 2);
  c.stroke();

  c.strokeStyle = 'rgba(120, 218, 248, 0.22)';
  c.lineWidth = 5;
  c.setLineDash([24, 18]);
  c.beginPath();
  c.arc(cx, hy(142), hs(1275), Math.PI * 1.12, Math.PI * 1.88);
  c.stroke();
  c.setLineDash([]);

  // 5b. Curved Side Stairways (teal-tinted stepped ramps connecting Wings -> Sunken Blue Hall!)
  for (const side of [-1, 1]) {
    c.save();
    c.beginPath();
    if (side < 0) {
      c.arc(hx(-940), hy(-680), hs(760), Math.PI * 0.52, Math.PI * 0.99);
      c.arc(hx(-940), hy(-680), hs(160), Math.PI * 0.99, Math.PI * 0.52, true);
    } else {
      c.arc(hx(940), hy(-680), hs(760), Math.PI * 0.01, Math.PI * 0.48);
      c.arc(hx(940), hy(-680), hs(160), Math.PI * 0.48, Math.PI * 0.01, true);
    }
    c.closePath();
    c.fillStyle = '#264454';
    c.fill();
    // Stepped stair treads radiating cleanly down into the sunken hall
    c.clip();
    c.strokeStyle = 'rgba(132, 224, 248, 0.24)';
    c.lineWidth = 4;
    for (let k = 1; k <= 7; k++) {
      const ang = side < 0 ? (Math.PI * (0.54 + k * 0.055)) : (Math.PI * (0.46 - k * 0.055));
      c.beginPath();
      c.moveTo(hx(side * 940) + Math.cos(ang) * hs(150), hy(-680) + Math.sin(ang) * hs(150));
      c.lineTo(hx(side * 940) + Math.cos(ang) * hs(770), hy(-680) + Math.sin(ang) * hs(770));
      c.stroke();
    }
    c.restore();
  }

  // 5c. Central Spine Pass-Through Ramp (between the two massive transverse spine blocks!)
  rect(c, hx(-135), hy(260), hs(270), hs(455), '#254454');
  for (let sy = hy(220); sy <= hy(-150); sy += 30) {
    rect(c, hx(-120), sy, hs(240), 4, 'rgba(140, 226, 250, 0.25)');
  }

  // 5d. South Sunken Main Laboratory Hall (-6328 — deeper cool blue-slate lab floor!)
  rect(c, hx(-1080), hy(-195), hs(2160), hs(1215), '#23384d');
  c.strokeStyle = 'rgba(84, 206, 245, 0.22)';
  c.lineWidth = 5;
  c.strokeRect(hx(-1070), hy(-205), hs(2140), hs(1195));
  c.strokeStyle = '#e86832aa';
  c.lineWidth = 8;
  c.beginPath();
  c.arc(cx, hy(-820), hs(265), 0, Math.PI * 2);
  c.stroke();

  // Iconic Red-Orange Door Threshold Guides on West/East Wings & South Portico
  for (const side of [-1, 1]) {
    rect(c, hx(side < 0 ? -2245 : 2215), hy(315), 14, hs(190), '#e8683288');
    rect(c, hx(side < 0 ? -2190 : 2160), hy(-215), 14, hs(190), '#e8683288');
  }
  c.restore();

  // Subtle Blue & Red Spawn Lane Chevrons on outer plazas
  c.strokeStyle = 'rgba(87, 204, 255, 0.25)';
  c.lineWidth = 8;
  for (const ry of [520, 0, -520]) {
    const sx = hx(-2740), sy = hy(ry);
    c.beginPath(); c.moveTo(sx - 18, sy - 24); c.lineTo(sx + 10, sy); c.lineTo(sx - 18, sy + 24); c.stroke();
  }
  c.strokeStyle = 'rgba(255, 134, 98, 0.25)';
  for (const ry of [520, 0, -520]) {
    const sx = hx(2740), sy = hy(ry);
    c.beginPath(); c.moveTo(sx + 18, sy - 24); c.lineTo(sx - 10, sy); c.lineTo(sx + 18, sy + 24); c.stroke();
  }

  // Helper to run callback in an obstacle's local frame (handles rotated OBB & AABB uniformly)
  const inLocalRect = (r, fn) => {
    c.save();
    c.translate(r.x + r.w * 0.5, r.y + r.h * 0.5);
    if (r.angle) c.rotate(r.angle);
    c.translate(-r.w * 0.5, -r.h * 0.5);
    fn(r.w, r.h);
    c.restore();
  };

  // 6. FULL-HEIGHT WALLS & CIRCULAR STRUCTURES (Pass 1: unified cast shadows & ink outlines)
  for (const wl of map.walls) {
    if (wl.shape === 'circle') {
      c.fillStyle = '#070f188c';
      c.beginPath(); c.arc(wl.cx + 5, wl.cy + 10, wl.r + 4, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#0c1622';
      c.beginPath(); c.arc(wl.cx, wl.cy, wl.r + 3, 0, Math.PI * 2); c.fill();
      continue;
    }
    inLocalRect(wl, (a, b) => {
      rect(c, -2, 6, a + 8, b + 6, '#070f1888');
      rect(c, -3, -3, a + 6, b + 6, '#0c1622');
    });
  }

  // Pass 2: Authentic Olympus Hammond Robotics Ceramic-White, Orange & Cherry-Blossom Craft
  for (const wl of map.walls) {
    if (wl.shape === 'circle') {
      const { cx: ox, cy: oy, r, kind } = wl;
      if (kind === 'rotundaCore' || kind === 'labCore') {
        // Iconic Circular Hammond Reactor / Chimney Pedestal Column
        c.fillStyle = '#4a6074';
        c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#e5eef6';
        c.beginPath(); c.arc(ox, oy - 3, r * 0.92, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#ee6830';
        c.lineWidth = Math.max(8, r * 0.14);
        c.beginPath(); c.arc(ox, oy - 3, r * 0.72, 0, Math.PI * 2); c.stroke();
        c.fillStyle = '#182635';
        c.beginPath(); c.arc(ox, oy - 3, r * 0.48, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#40dbf8';
        c.lineWidth = 5;
        c.beginPath(); c.arc(ox, oy - 3, r * 0.30, 0, Math.PI * 2); c.stroke();
        c.fillStyle = '#a8f3ff';
        c.beginPath(); c.arc(ox, oy - 3, r * 0.13, 0, Math.PI * 2); c.fill();
      } else if (kind === 'planterTree') {
        // Iconic Olympus Circular Concrete Planter with Pink Cherry Blossom Tree!
        c.fillStyle = '#b4c6d6';
        c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#eef5fb';
        c.beginPath(); c.arc(ox, oy - 2, r * 0.94, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#25503f';
        c.beginPath(); c.arc(ox, oy, r * 0.78, 0, Math.PI * 2); c.fill();
        // Sculpted pink sakura blossom crown tufts
        const tufts = [[-0.28, -0.22, 0.40], [0.30, -0.18, 0.38], [0.02, 0.28, 0.42], [-0.26, 0.22, 0.34], [0.24, 0.20, 0.33], [0, -0.02, 0.38]];
        for (const [tx, ty, tr] of tufts) {
          c.fillStyle = '#d96b96';
          c.beginPath(); c.arc(ox + tx * r, oy + ty * r + 3, tr * r, 0, Math.PI * 2); c.fill();
          c.fillStyle = '#f59ec0';
          c.beginPath(); c.arc(ox + tx * r, oy + ty * r - 2, tr * r * 0.82, 0, Math.PI * 2); c.fill();
        }
        c.fillStyle = '#ffd0e3';
        c.beginPath(); c.arc(ox - r * 0.1, oy - r * 0.12, r * 0.20, 0, Math.PI * 2); c.fill();
      } else if (kind === 'mullion') {
        // Glass Curtain Wall Steel Mullion Pier
        c.fillStyle = '#536b80';
        c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#e7f0f8';
        c.beginPath(); c.arc(ox, oy - 2, r * 0.82, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#e86832';
        c.beginPath(); c.arc(ox, oy - 2, r * 0.34, 0, Math.PI * 2); c.fill();
      } else {
        // Interior Rotunda Structural White Column
        c.fillStyle = '#4e657a';
        c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#e3edf6';
        c.beginPath(); c.arc(ox, oy - 3, r * 0.88, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#3ed4f2';
        c.lineWidth = 4;
        c.beginPath(); c.arc(ox, oy - 3, r * 0.52, 0, Math.PI * 2); c.stroke();
      }
      continue;
    }

    inLocalRect(wl, (a, b) => {
      if (wl.kind === 'spine') {
        // Massive Central Transverse Lab Spine (housing roof chimney structural base!)
        rect(c, 0, 0, a, b, '#3b4e61');
        rect(c, 0, 0, a, b - 10, '#c9d7e4');
        rect(c, 0, 0, a, 6, '#f4f9fd');
        // Dark industrial machinery roof bays & Hammond orange structural accent ribs
        rect(c, 24, 24, a - 48, b - 58, '#283848');
        rect(c, 34, 34, a - 68, b - 78, '#34475a');
        rect(c, 24, 24, a - 48, 12, '#e86832');
        rect(c, 24, b - 46, a - 48, 12, '#e86832');
        for (let vx = 68; vx < a - 80; vx += 76) {
          rect(c, vx, 56, 36, b - 122, '#223140');
          rect(c, vx + 6, 64, 24, b - 138, '#4d657c');
        }
      } else if (wl.kind === 'cliff') {
        // Angled Olympus sunken basin rim terrace
        rect(c, 0, 0, a, b, '#374957');
        rect(c, 0, 0, a, b - 10, '#5a7183');
        rect(c, 0, 0, a, 6, '#8da6b9');
        rect(c, 18, 18, Math.max(8, a - 36), Math.max(8, b - 44), '#6c8496');
      } else if (wl.kind === 'monolith') {
        // Iconic White Hammond Logo Exterior Wing Monolith Pier
        rect(c, 0, 0, a, b, '#4b6176');
        rect(c, 0, 0, a, b - 8, '#e8f1f8');
        rect(c, 0, 0, a, 5, '#ffffff');
        rect(c, 14, Math.floor((b - 8) / 2) - 5, Math.max(8, a - 28), 10, '#e86832');
      } else if (wl.kind === 'shell' || wl.kind === 'labwall') {
        const isShell = wl.kind === 'shell';
        rect(c, 0, 0, a, b, isShell ? '#4f667c' : '#455c70');
        rect(c, 0, 0, a, b - 7, isShell ? '#e0eaf3' : '#cad9e6');
        rect(c, 0, 0, a, 4, '#f8fbff');
        const accent = isShell ? '#e86832' : '#3dd4f2';
        if (a >= b) {
          rect(c, 8, Math.floor((b - 7) / 2) - 3, Math.max(6, a - 16), 5, accent);
        } else {
          rect(c, Math.floor(a / 2) - 3, 8, 5, Math.max(6, b - 20), accent);
        }
      } else {
        // Outer curved water retaining walls
        rect(c, 0, 0, a, b, '#42576a');
        rect(c, 0, 0, a, b - 7, '#a8bacb');
        rect(c, 0, 0, a, 4, '#dce8f2');
        rect(c, 10, Math.floor((b - 7) / 2) - 2, Math.max(6, a - 20), 4, '#4ebde2');
      }
    });
  }

  // 7. LOW TACTICAL COVERS (L-consoles, wing desks, supply bins, planters & glass rails)
  for (const cv of map.covers) {
    inLocalRect(cv, (a, b) => {
      const length = Math.max(a, b);
      const depth = Math.min(a, b);
      c.save();
      c.translate(a * 0.5, b * 0.5);
      if (b > a) c.rotate(-Math.PI / 2);
      c.translate(-length * 0.5, -depth * 0.5);

      if (cv.kind === 'rail') {
        for (const v of [3, depth - 9]) {
          rect(c, 0, v - 2, length, 9, '#101d28');
          rect(c, 0, v, length, 5, '#e3eff8');
        }
        rect(c, 10, 8, length - 20, depth - 16, 'rgba(92, 224, 250, 0.25)');
        for (const px of [0, length - 12]) {
          rect(c, px - 2, -2, 16, depth + 4, '#101d28');
          rect(c, px, 0, 12, depth, '#f1f7fd');
        }
      } else if (cv.kind === 'bin') {
        // Iconic Apex Red/Blue Supply Bin Pods along the curved outer glass facade
        rect(c, -3, -3, length + 6, depth + 6, '#0f1924');
        rect(c, 0, 0, length, depth, '#9c372a');
        rect(c, 0, 0, length, depth - 5, '#e45c44');
        rect(c, 10, 6, length - 20, Math.max(6, depth - 17), '#f5c768');
      } else if (cv.kind === 'planter') {
        rect(c, -3, -3, length + 6, depth + 6, '#0f1924');
        rect(c, 0, 0, length, depth, '#b67d2e');
        rect(c, 0, 0, length, depth - 5, '#efb852');
        rect(c, 8, 6, length - 16, Math.max(6, depth - 16), '#295947');
      } else {
        // Hammond Lab Research Consoles (amber crouch-cover rim + cyan screens)
        rect(c, -3, -3, length + 6, depth + 6, '#0f1924');
        rect(c, 0, 0, length, depth, '#b87f31');
        rect(c, 0, 0, length, depth - 5, '#f0ba55');
        rect(c, 8, 6, length - 16, Math.max(6, depth - 16), '#223344');
        for (let sx = 16; sx < length - 34; sx += 44) {
          rect(c, sx, 10, 26, Math.max(5, depth - 24), '#48daf7');
        }
      }
      c.restore();
    });
  }

  c.restore();
  c.restore();
}

function paintTerrain(gCanvas, map) {
  const w = map.width || 2400;
  const h = map.height || 1440;
  const gw = Math.ceil((w + PAD * 2) / 2);
  const gh = Math.ceil((h + PAD * 2) / 2);
  if (gCanvas.width !== gw || gCanvas.height !== gh) {
    gCanvas.width = gw;
    gCanvas.height = gh;
  }

  const c = gCanvas.getContext('2d');
  if (map.theme === 'hammond') return paintHammond(c, map);
  if (map.floors) return paintTerminal(c, map);
  c.imageSmoothingEnabled = false;
  c.setTransform(1, 0, 0, 1, PAD / 2, PAD / 2);

  const rng = createRng(1337 + w * 7 + h * 13);
  const rand = (n) => Math.floor(rng() * n);
  const pick = (arr) => arr[rand(arr.length)];
  const box = (x, y, width, height, color) =>
    rect(c, Math.floor(x / 2), Math.floor(y / 2), Math.ceil(width / 2), Math.ceil(height / 2), color);

  // 1. Recessed S2 Industrial Dock outer border frame
  box(-PAD, -PAD, w + PAD * 2, h + PAD * 2, '#111f32');

  // 2. 80x80 S2 weathered steel/concrete deck plates with rivets & vents
  const deckTiles = ['#3d5366', '#384e61', '#3b5164', '#394f62'];
  for (let x = 0; x < w; x += 80) {
    for (let y = 0; y < h; y += 80) {
      box(x, y, 80, 80, '#233547');
      box(x + 2, y + 2, 78, 78, pick(deckTiles));
      box(x + 2, y + 2, 78, 2, '#546f83');
      box(x + 2, y + 4, 2, 76, '#486277');
      // Corner rivets
      for (const rx of [6, 72]) {
        for (const ry of [6, 72]) {
          box(x + rx, y + ry, 4, 4, '#293d50');
          box(x + rx, y + ry + 4, 4, 2, '#5a7688');
        }
      }
      // Industrial deck vent grates on symmetric flanks
      if ((x === 160 || x === w - 240 || x === 640 || x === w - 720) && (y === 240 || y === h - 320)) {
        box(x + 14, y + 12, 52, 56, '#6e8899');
        box(x + 16, y + 12, 48, 54, '#1b3040');
        for (let i = 0; i < 6; i++) {
          box(x + 18, y + 16 + i * 8, 44, 4, '#435d70');
        }
      }
    }
  }

  // 3. Subtle worn concrete patches & weathered scuff/grime pixels
  for (let i = 0; i < 240; i++) {
    const px = rand(w);
    const py = rand(h);
    const col = pick(['#1326381c', '#8ab8c416', '#21374a22']);
    for (let j = 0; j < 4; j++) {
      box(px + rand(36), py + rand(28), rand(26) + 6, rand(14) + 4, col);
    }
  }
  for (let i = 0; i < 3600; i++) {
    box(rand(w), rand(h), rand(14) + 2, 2, pick(['#14283b28', '#8fc0cb1d']));
  }

  // 4. S2 dock yellow-striped lane rails along top & bottom corridors
  for (const y of [48, h - 48]) {
    box(0, y - 8, w, 16, '#1c3143');
    box(0, y - 4, w, 8, '#2d4559');
    for (let x = 0; x < w; x += 40) {
      box(x, y - 2, 24, 4, '#f4c05b98');
    }
  }

  // 5. Painted weathered tactical markings (Firing Range vs Arenas)
  const isRange = map.mode === 'range' || !!map.playerZone;
  const cx = w / 2;
  const cy = h / 2;
  const stripe = (x, y, sw, sh, col = '#fff4c788') => {
    for (let a = 0; a < sw; a += 2) {
      for (let b = 0; b < sh; b += 2) {
        if (rand(10) > 1) box(x + a, y + b, 2, 2, col);
      }
    }
  };

  if (isRange && map.playerZone) {
    const pz = map.playerZone;
    // Recessed shooting bay floor tint inside playerZone
    box(pz.x, pz.y, pz.w, pz.h, '#14223048');
    // Bay perimeter painted lines (top, bottom, left)
    stripe(pz.x, pz.y, pz.w, 4, '#fff4c770');
    stripe(pz.x, pz.y + pz.h - 4, pz.w, 4, '#fff4c770');
    stripe(pz.x, pz.y, 4, pz.h, '#fff4c770');

    // Bold yellow/black diagonal hazard firing line along x = pz.x + pz.w
    const fx = pz.x + pz.w;
    box(fx - 6, pz.y - 4, 14, pz.h + 8, INK);
    box(fx - 4, pz.y, 10, pz.h, '#1d2d3e');
    for (let fy = pz.y + 4; fy < pz.y + pz.h - 10; fy += 24) {
      box(fx - 4, fy, 10, 12, '#f4c05b');
      box(fx - 4, fy, 10, 2, '#fff4c7');
    }

    // 4 heavy steel corner posts on playerZone
    for (const [px, py] of [
      [pz.x, pz.y],
      [pz.x + pz.w, pz.y],
      [pz.x, pz.y + pz.h],
      [pz.x + pz.w, pz.y + pz.h],
    ]) {
      box(px - 10, py - 10, 20, 20, INK);
      box(px - 8, py - 8, 16, 16, '#486073');
      box(px - 8, py - 8, 16, 4, '#9ec2d4');
      box(px - 4, py - 4, 8, 8, '#ffbd42');
    }

    // Spawn pad marker inside shooting bay
    const spA = map.spawns?.[0]?.a;
    if (spA) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          stripe(spA.x + sx * 36 - (sx > 0 ? 14 : 0), spA.y + sy * 36, 18, 4, '#57ccff90');
          stripe(spA.x + sx * 36, spA.y + sy * 36 - (sy > 0 ? 14 : 0), 4, 18, '#57ccff90');
        }
      }
      for (let i = 0; i < 5; i++) {
        stripe(spA.x + 52 + i * 2, spA.y - 10 + i * 2, 6, 4, '#57ccff88');
        stripe(spA.x + 52 + i * 2, spA.y + 8 - i * 2, 6, 4, '#57ccff88');
      }
    }

    // Downrange yardage lines (subtle vertical range ticks)
    for (const rx of [760, 1140, 1560]) {
      if (rx < w - 80) {
        for (let ry = 120; ry < h - 120; ry += 32) {
          stripe(rx - 2, ry, 4, 14, '#fff4c738');
        }
      }
    }

    // Steel patrol rails embedded in floor for moving targets
    for (const tg of (map.targets || [])) {
      if (!tg.patrol) continue;
      if (tg.patrol.axis === 'y') {
        const y0 = Math.min(tg.patrol.min, tg.patrol.max) - 18;
        const y1 = Math.max(tg.patrol.min, tg.patrol.max) + 18;
        const rh = y1 - y0;
        box(tg.x - 10, y0, 20, rh, '#0c1a29');
        box(tg.x - 8, y0 + 2, 16, rh - 4, '#24364a');
        for (let ry = y0 + 8; ry < y1 - 8; ry += 16) {
          box(tg.x - 8, ry, 16, 4, '#384e61');
        }
        box(tg.x - 6, y0 + 4, 2, rh - 8, '#8fb0c4');
        box(tg.x + 4, y0 + 4, 2, rh - 8, '#8fb0c4');
        // End bumper blocks
        for (const ey of [y0, y1 - 10]) {
          box(tg.x - 12, ey, 24, 10, INK);
          box(tg.x - 10, ey + 2, 20, 6, '#486073');
          box(tg.x - 6, ey + 2, 12, 4, '#ffbd42');
        }
      } else if (tg.patrol.axis === 'x') {
        const x0 = Math.min(tg.patrol.min, tg.patrol.max) - 18;
        const x1 = Math.max(tg.patrol.min, tg.patrol.max) + 18;
        const rw = x1 - x0;
        box(x0, tg.y - 10, rw, 20, '#0c1a29');
        box(x0 + 2, tg.y - 8, rw - 4, 16, '#24364a');
        for (let rx = x0 + 8; rx < x1 - 8; rx += 16) {
          box(rx, tg.y - 8, 4, 16, '#384e61');
        }
        box(x0 + 4, tg.y - 6, rw - 8, 2, '#8fb0c4');
        box(x0 + 4, tg.y + 4, rw - 8, 2, '#8fb0c4');
      }
    }
  } else {
    // Central contest ring & crosshair (Arenas)
    for (let i = 0; i < 360; i += 2) {
      const a = (i * Math.PI) / 180;
      if (i % 90 > 8 && i % 90 < 82) {
        stripe(cx + Math.cos(a) * 92 - 2, cy + Math.sin(a) * 92 - 2, 4, 4);
      }
    }
    stripe(cx - 22, cy - 2, 44, 4);
    stripe(cx - 2, cy - 22, 4, 44);
    for (let y = 72; y < h - 72; y += 28) {
      if (Math.abs(y - cy) > 98) stripe(cx - 2, y, 4, 16, '#fff4c766');
    }
    // Spawn brackets & directional chevrons (3v3 spawns3v3 or legacy 1v1 spawns)
    const spawnList = [];
    if (map.spawns3v3 && Array.isArray(map.spawns3v3.team0) && Array.isArray(map.spawns3v3.team1)) {
      for (const s of map.spawns3v3.team0) spawnList.push({ x: s.x, y: s.y, dir: 1, col: '#57ccff90' });
      for (const s of map.spawns3v3.team1) spawnList.push({ x: s.x, y: s.y, dir: -1, col: '#ff866290' });
    } else if (map.spawns?.[0]) {
      const sp = map.spawns[0];
      spawnList.push({ x: sp.a.x, y: sp.a.y, dir: 1, col: '#57ccff90' });
      spawnList.push({ x: sp.b.x, y: sp.b.y, dir: -1, col: '#ff866290' });
    }
    for (const s of spawnList) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          stripe(s.x + sx * 36 - (sx > 0 ? 14 : 0), s.y + sy * 36, 18, 4, s.col);
          stripe(s.x + sx * 36, s.y + sy * 36 - (sy > 0 ? 14 : 0), 4, 18, s.col);
        }
      }
      for (let i = 0; i < 5; i++) {
        const fx = s.x + s.dir * (52 + 2 * i);
        stripe(fx, s.y - 10 + i * 2, 6, 4, s.col);
        stripe(fx, s.y + 8 - i * 2, 6, 4, s.col);
      }
    }
  }

  // 6. Outer S2 Dock perimeter rails, glowing cyan deck strips & side cleats
  for (const y of [-28, h + 10]) {
    box(0, y, w, 6, '#537185');
    box(0, y + 10, w, 4, '#344c67');
    for (let x = 0; x < w; x += 80) {
      box(x, y - 4, 16, 24, '#213448');
      box(x + 2, y, 12, 4, '#82939e');
      box(x + 24, y + 10, 40, 4, '#45dbef');
    }
  }
  for (const x of [-26, w + 12]) {
    for (let y = 0; y < h; y += 40) {
      box(x, y, 14, 32, '#34516c');
      box(x + 4, y, 4, 30, '#6291aa');
    }
  }

  // 7. Low Covers: S2-style tactile wooden/amber-steel tactical crates & barricades
  //    (Warm amber/rust craft clearly lower & distinct from tall cool-steel high walls)
  const covers = map.covers || [];
  // Pass 1: grounded low cast shadows
  for (const cv of covers) {
    box(cv.x + 4, cv.y + 6, cv.w + 2, cv.h + 2, '#0a142072');
  }
  // Pass 2: pixel-crafted reinforced tactical crate / barricade blocks
  const cratePlanks = ['#c57d36', '#b9712d', '#cd853b', '#ba7431'];
  for (const cv of covers) {
    // Dark ink border
    box(cv.x - 2, cv.y - 2, cv.w + 4, cv.h + 4, INK);
    // Dark lower depth face
    box(cv.x, cv.y, cv.w, cv.h, '#6b371b');
    // Top beveled body
    box(cv.x, cv.y, cv.w, Math.max(4, cv.h - 4), '#8f4f24');

    const horiz = cv.w >= cv.h;
    const step = 28;
    if (horiz) {
      for (let px = cv.x + 2; px < cv.x + cv.w - 4; px += step) {
        const pw = Math.min(step - 2, cv.x + cv.w - 2 - px);
        if (pw <= 2) continue;
        box(px, cv.y + 2, pw, Math.max(4, cv.h - 8), pick(cratePlanks));
        // Crisp warm top highlight
        box(px, cv.y + 2, pw, 2, '#ffd07a');
        // Wood/steel seam accent
        box(px + 4, cv.y + Math.floor(cv.h * 0.45), Math.max(4, pw - 8), 2, '#7d411f88');
      }
    } else {
      for (let py = cv.y + 2; py < cv.y + cv.h - 4; py += step) {
        const ph = Math.min(step - 2, cv.y + cv.h - 2 - py);
        if (ph <= 2) continue;
        box(cv.x + 2, py, Math.max(4, cv.w - 4), ph, pick(cratePlanks));
        box(cv.x + 2, py, Math.max(4, cv.w - 4), 2, '#ffd07a');
        box(cv.x + 4, py + Math.floor(ph * 0.5), Math.max(4, cv.w - 8), 2, '#7d411f88');
      }
    }

    // Steel armored end-caps with yellow hazard tick (clearly identifies low tactical cover)
    if (horiz && cv.w >= 48) {
      for (const ex of [cv.x, cv.x + cv.w - 14]) {
        box(ex, cv.y, 14, cv.h, '#1d2d3e');
        box(ex + 2, cv.y + 2, 10, Math.max(4, cv.h - 6), '#486073');
        box(ex + 2, cv.y + 2, 10, 2, '#9ec2d4');
        box(ex + 4, cv.y + Math.floor(cv.h / 2) - 2, 6, 4, '#ffbd42');
      }
    } else if (!horiz && cv.h >= 48) {
      for (const ey of [cv.y, cv.y + cv.h - 14]) {
        box(cv.x, ey, cv.w, 14, '#1d2d3e');
        box(cv.x + 2, ey + 2, Math.max(4, cv.w - 4), 10, '#486073');
        box(cv.x + 2, ey + 2, Math.max(4, cv.w - 4), 2, '#9ec2d4');
        box(cv.x + Math.floor(cv.w / 2) - 2, ey + 4, 4, 6, '#ffbd42');
      }
    }
  }

  // 8. High Walls: S2 Heavy Armored Steel/Concrete Architectural Structures
  const walls = map.walls || [];
  // Pass 1: Deep grounded cast shadows (exact S2 dock wall shadow tones)
  for (const wl of walls) {
    box(wl.x + 8, wl.y + 12, wl.w + 2, wl.h + 4, '#09142388');
    box(wl.x + 4, wl.y + 6, wl.w, wl.h + 6, '#0a162052');
  }
  // Pass 2: Solid S2 heavy steel bulkhead walls & armored blocks
  const steelPlates = ['#4c6477', '#556f85', '#51697c'];
  for (const wl of walls) {
    const thin = Math.min(wl.w, wl.h) <= 46;
    if (thin) {
      const vertical = wl.h > wl.w;
      const len = vertical ? wl.h : wl.w;
      const thick = vertical ? wl.w : wl.h;

      c.save();
      c.translate((wl.x + wl.w / 2) / 2, (wl.y + wl.h / 2) / 2);
      if (vertical) c.rotate(Math.PI / 2);
      c.translate(-len / 4, 0);

      const halfT = Math.floor(thick / 2);
      // Heavy #0c1a29 outer ink frame (extra bottom skirt for 3D height)
      box(-2, -halfT - 2, len + 4, thick + 6, '#0c1a29');
      // Lower shaded wall face
      box(0, halfT - 6, len, 8, '#32485a');
      // Main bright steel upper deck
      box(0, -halfT, len, thick - 4, '#7791a4');
      // Crisp top bevel highlight
      box(0, -halfT, len, 4, '#b9d7e3');
      // Dark armored inner channel
      box(0, -4, len, 8, '#24364a');

      // Repeating bulkhead ribs + S2 glowing cyan tech strips
      for (let x = 28; x < len - 36; x += 44) {
        box(x, -halfT, 6, thick - 4, '#33495a');
        box(x + 8, -2, Math.min(24, len - 34 - x), 4, '#75e3f7');
      }

      // Armored end-caps with S2 yellow hazard chevrons
      if (len >= 68) {
        for (const ex of [0, len - 28]) {
          box(ex, -halfT - 2, 28, thick + 4, '#152333');
          box(ex + 2, -halfT, 24, thick - 2, '#496073');
          box(ex + 2, -halfT, 24, 2, '#9fc2d4');
          box(ex + 2, -6, 24, 12, '#1a2530');
          for (let j = 0; j < 6; j++) {
            box(ex + 4 + j * 2, 4 - j * 2, 10, 2, '#ffbd42');
          }
        }
      }
      c.restore();
    } else {
      // Heavy blocky architectural structure (S2 steel cover() plate craft)
      box(wl.x - 2, wl.y - 2, wl.w + 4, wl.h + 8, '#0c1a29');
      // Lower 3D skirt
      box(wl.x, wl.y + wl.h - 4, wl.w, 8, '#293c4d');
      // Tiled 44x44 riveted steel plates
      const size = 44;
      for (let py = wl.y; py < wl.y + wl.h; py += size) {
        for (let px = wl.x; px < wl.x + wl.w; px += size) {
          const pw = Math.min(size, wl.x + wl.w - px);
          const ph = Math.min(size, wl.y + wl.h - py);
          box(px, py, pw - 2, ph - 2, pick(steelPlates));
          box(px, py, pw - 2, 2, '#b9d7e39a');
          if (pw >= 24 && ph >= 24) {
            box(px + 4, py + 4, 4, 4, '#0c1a29');
            box(px + 4, py + 8, 4, 2, '#b9d7e3');
            box(px + 10, py + Math.floor(ph * 0.5), Math.max(8, pw - 20), 4, '#33495a');
          }
        }
      }
      // Crisp 3D top/left highlight & bottom/right shade rim
      box(wl.x, wl.y, wl.w, 4, '#b9d7e3');
      box(wl.x, wl.y, 4, wl.h, '#93b2c4');
      box(wl.x, wl.y + wl.h - 4, wl.w, 4, '#24364a');
      box(wl.x + wl.w - 4, wl.y, 4, wl.h, '#24364a');
      // Outer ink contour
      box(wl.x - 2, wl.y - 2, wl.w + 4, 2, '#0c1a29');
      box(wl.x - 2, wl.y + wl.h + 4, wl.w + 4, 2, '#0c1a29');
    }
  }
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const view = {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    mapW: 2400,
    mapH: 1440,
    cssW: 0,
    cssH: 0,
    dpr: 1,
  };

  let lastFrameMs = 0;
  let lastProcessedTick = -1;
  let elapsed = 0;

  let groundCanvas = null;
  let terrainKey = '';
  let fogCanvas = null;

  const particles = [];
  const shards = [];
  const floatTexts = [];
  const rings = [];
  const flashes = [];
  const scans = [];
  const slideTrails = [];
  const hitMarker = { age: 1, life: 0.16, color: '#ffffff', heavy: false };
  const doorSlides = new WeakMap();

  function ensureTerrain(map) {
    if (typeof document === 'undefined') return null;
    const key = `${map.id}:${map.mode ?? ''}:${map.width}x${map.height}:${map.walls?.length ?? 0}:${map.covers?.length ?? 0}:${map.targets?.length ?? 0}`;
    if (!groundCanvas) {
      groundCanvas = document.createElement('canvas');
    }
    if (terrainKey !== key) {
      terrainKey = key;
      paintTerrain(groundCanvas, map);
    }
    return groundCanvas;
  }

  function resetEffects() {
    particles.length = 0;
    shards.length = 0;
    floatTexts.length = 0;
    rings.length = 0;
    flashes.length = 0;
    scans.length = 0;
    slideTrails.length = 0;
    hitMarker.age = 1;
    lastProcessedTick = -1;
  }

  function syncViewport(mapW, mapH, leftInset = 0) {
    const rectBounds = canvas.getBoundingClientRect();
    if (rectBounds.width < 2 || rectBounds.height < 2) return false;
    const cssW = rectBounds.width;
    const cssH = rectBounds.height;
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    // Fit full arena + S2 PAD dock frame cleanly inside viewport (respecting optional left loadout rack)
    const margin = 4;
    const padLeft = Math.max(0, leftInset || 0);
    const availW = Math.max(1, cssW - padLeft - margin * 2);
    const availH = Math.max(1, cssH - margin * 2);
    const totalW = mapW + PAD * 2;
    const totalH = mapH + PAD * 2;
    const scale = Math.min(availW / totalW, availH / totalH);
    const offsetX = padLeft + (cssW - padLeft - mapW * scale) * 0.5;
    const offsetY = (cssH - mapH * scale) * 0.5;

    view.scale = scale;
    view.offsetX = offsetX;
    view.offsetY = offsetY;
    view.mapW = mapW;
    view.mapH = mapH;
    view.cssW = cssW;
    view.cssH = cssH;
    view.dpr = dpr;
    return true;
  }

  function screenToWorld(clientX, clientY) {
    const rectBounds = canvas.getBoundingClientRect();
    const cx = clientX - rectBounds.left;
    const cy = clientY - rectBounds.top;
    return {
      x: (cx - view.offsetX) / view.scale,
      y: (cy - view.offsetY) / view.scale,
    };
  }

  function worldToScreen(wx, wy) {
    const rectBounds = canvas.getBoundingClientRect();
    return {
      clientX: rectBounds.left + view.offsetX + wx * view.scale,
      clientY: rectBounds.top + view.offsetY + wy * view.scale,
    };
  }

  function spawnMuzzleFlash(x, y, angle, color, size = 14) {
    flashes.push({ x, y, angle, color, size, age: 0, life: 0.085 });
    for (let i = 0; i < 5; i++) {
      const a = angle + (Math.random() - 0.5) * 0.9;
      const spd = 80 + Math.random() * 145;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 5 + Math.random() * 4,
        palette: 'fire',
        color,
        age: 0,
        life: 0.14 + Math.random() * 0.09,
        drag: 0.88,
      });
    }
  }

  function spawnHitSparks(x, y, isShield, amped, isWhiteArmor = false) {
    const color = amped ? '#fde047' : (isShield ? (isWhiteArmor ? '#edf3ff' : '#57ccff') : '#f6553d');
    const count = isShield ? 9 : 7;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 185;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 5 + Math.random() * 5,
        palette: amped ? 'gold' : (isShield ? (isWhiteArmor ? 'whiteShield' : 'shield') : 'fire'),
        color,
        age: 0,
        life: 0.18 + Math.random() * 0.14,
        drag: 0.9,
      });
    }
  }

  function spawnShieldCrack(x, y, isWhiteArmor = false) {
    rings.push({ x, y, r0: 10, r1: 62, color: isWhiteArmor ? '#edf3ff' : '#57ccff', width: 4, age: 0, life: 0.34 });
    rings.push({ x, y, r0: 6, r1: 40, color: '#ffffff', width: 2.5, age: 0, life: 0.22 });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const spd = 115 + Math.random() * 200;
      const shardCol = isWhiteArmor
        ? (i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? '#edf3ff' : '#cbd5e1'))
        : (i % 3 === 0 ? '#c2f5ff' : (i % 2 === 0 ? '#57ccff' : '#238dff'));
      shards.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 6 + Math.random() * 6,
        color: shardCol,
        age: 0,
        life: 0.36 + Math.random() * 0.22,
      });
    }
  }

  function spawnHealRing(x, y, healKind, isWhiteArmor = false) {
    const isHp = healKind === 'medkit' || healKind === 'hp';
    const color = isHp ? '#4ade80' : (isWhiteArmor ? '#edf3ff' : '#57ccff');
    rings.push({ x, y, r0: 14, r1: 56, color, width: 3.5, age: 0, life: 0.42 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      particles.push({
        x: x + Math.cos(a) * 16,
        y: y + Math.sin(a) * 16,
        vx: Math.cos(a) * 48,
        vy: Math.sin(a) * 48 - 26,
        size: 6,
        palette: 'flat',
        color,
        age: 0,
        life: 0.35 + Math.random() * 0.15,
        drag: 0.94,
      });
    }
  }

  function spawnKillBurst(x, y, side, isTarget = false) {
    if (isTarget) {
      rings.push({ x, y, r0: 8, r1: 54, color: '#fde047', width: 3.5, age: 0, life: 0.34 });
      for (let i = 0; i < 20; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 60 + Math.random() * 175;
        particles.push({
          x, y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          size: 7 + Math.random() * 5,
          palette: i % 3 === 0 ? 'gold' : 'fire',
          color: '#fde047',
          age: 0,
          life: 0.24 + Math.random() * 0.24,
          drag: 0.9,
        });
      }
      return;
    }
    const c = (SIDE_META[side] ?? SIDE_META[0]).main;
    rings.push({ x, y, r0: 10, r1: 82, color: c, width: 4.5, age: 0, life: 0.48 });
    rings.push({ x, y, r0: 4, r1: 52, color: '#fff8b4', width: 3, age: 0, life: 0.3 });
    // Iconic S2 pixel explosion cloud (shrinking fire squares)
    for (let i = 0; i < 42; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 210;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 10 + Math.random() * 8,
        palette: 'fire',
        color: c,
        age: 0,
        life: 0.36 + Math.random() * 0.42,
        drag: 0.91,
      });
    }
  }

  function getTeam(obj) {
    return obj?.team ?? obj?.side ?? 0;
  }

  function isPointVisibleToPolys(x, y, polys) {
    if (!polys || polys.length === 0) return false;
    for (let i = 0; i < polys.length; i++) {
      if (pointInPolygon(x, y, polys[i])) return true;
    }
    return false;
  }

  function isCircleVisibleToPolys(x, y, r, polys) {
    if (!polys || polys.length === 0) return false;
    for (let i = 0; i < polys.length; i++) {
      if (circleInPolygon(x, y, r, polys[i])) return true;
    }
    return false;
  }

  function isScannedForTeam(entity, viewTeam) {
    if (!entity) return false;
    if (Array.isArray(entity.scanRevealByTeam)) {
      return (entity.scanRevealByTeam[viewTeam] ?? 0) > 0;
    }
    return (entity.scanRevealTicks ?? 0) > 0;
  }

  // Figure height 20. Clipped corners, broad strokes and open counters
  // keep these legible at both camera scales, independent of OS fonts.
  const hitDigits = [
    'M0 4L4 0H10Q13 0 13 3V16L9 20H3Q0 20 0 17ZM4.5 5V16H7.5L8.5 15V4H5.5Z',
    'M0 3L5 0H8V20H3.5V5.5L0 7Z',
    'M0 4L4 0H10Q13 0 13 3V7.5Q13 9 11.4 10.4L4.8 16H13L12.3 20H0V15L8.5 7.5V4H5.5L4.5 5V6.4H0Z',
    'M1 0H10Q13 0 13 3V7.6L10.4 10L13 12V16L9 20H0V16H7.5L8.5 15V12H3V8H7.5L8.5 7V4H0Z',
    'M5 0H10L4.6 12H8.2V6H12.5V12H14V16H12.5V20H8.2V16H0V12Z',
    'M0 0H13L12.3 4H4.5V7.4H10Q13 7.4 13 10.4V16L9 20H0V16H7.5L8.5 15V11.4H0Z',
    'M0 4L4 0H12.5L11.8 4H5.5L4.5 5V8H10Q13 8 13 11V16L9 20H3Q0 20 0 17ZM4.5 12V16H7.5L8.5 15V12Z',
    'M0 0H13V4L5.6 20H.6L8.3 4H0Z',
    'M0 3.5L3.5 0H10Q13 0 13 3V7.5L10.7 9.7L13 11.6V16.5L9.5 20H3Q0 20 0 17V12L2.3 9.9L0 8ZM4.4 5V8H7.6L8.6 7V4H5.4ZM4.4 13V16H7.6L8.6 15V12H5.4Z',
    'M0 4L4 0H10Q13 0 13 3V16L9 20H.5L1.2 16H7.5L8.5 15V12H3Q0 12 0 9ZM4.5 5V8H8.5V4H5.5Z',
  ].map(d => new Path2D(d));

  function setHitGlyphs(ft) {
    const path = new Path2D('M0 8.5H8V12H0Z');
    let advance = 10;
    for (const n of String(ft.damage)) {
      path.addPath(hitDigits[n], { e: advance });
      advance += n === '1' ? 10 : n === '4' ? 16 : 15;
    }
    ft.path = path;
    ft.width = advance - 2;
  }

  function addDamageNumber(ev, damage, tick, shotgun = false) {
    if (damage <= 0) return;
    const target = ev.targetIndex ?? ev.targetId;
    // Pellets from a single blast can land on adjacent simulation steps.
    if (shotgun && target != null) {
      const blast = floatTexts.find(f =>
        f.target === target && f.owner === ev.ownerIndex && f.blastTick != null && tick - f.blastTick <= 2);
      if (blast) {
        blast.damage += damage;
        setHitGlyphs(blast);
        return;
      }
    }
    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const f = floatTexts[i];
      if (f.damage && f.target === target && ++f.row > 2) floatTexts.splice(i, 1);
    }
    const label = {
      x: ev.x, y: ev.y, vy: 0, target, owner: ev.ownerIndex,
      blastTick: shotgun ? tick : null, damage, row: 0, age: 0, life: 0.68,
    };
    setHitGlyphs(label);
    floatTexts.push(label);
  }

  function ingestEvents(state, teamFovPolys, isFogView, viewTeam, damageOnly = false, humanIdx = null) {
    const tick = state.tick ?? 0;
    if (tick < lastProcessedTick) {
      resetEffects();
    }
    if (tick === lastProcessedTick) return;
    lastProcessedTick = tick;

    if (!damageOnly && state.tanks) {
      for (const t of state.tanks) {
        if (!t.alive) continue;
        if (t.state === 'slide') {
          const speed = Math.hypot(t.vx || 0, t.vy || 0);
          if (speed > 40) {
            slideTrails.push({
              x: t.x,
              y: t.y,
              vx: t.vx,
              vy: t.vy,
              side: getTeam(t),
              age: 0,
              life: 0.24,
            });
          }
        }
      }
    }

    const events = state.events;
    if (!events || events.length === 0) return;

    let crackedTarget = null;
    for (const ev of events) {
      const kind = ev.kind ?? ev.type;
      if (damageOnly && kind !== 'hit' && kind !== 'damage' && kind !== 'ringDmg') continue;
      const ex = ev.x ?? 0;
      const ey = ev.y ?? 0;
      const evTeam = ev.team ?? ev.side;
      const targetTeam = ev.targetTeam ?? ev.targetSide;
      const visible = !isFogView || evTeam === viewTeam || ev.attacker === viewTeam || targetTeam === viewTeam ||
        kind === 'scan' || kind === 'kill' ||
        isPointVisibleToPolys(ex, ey, teamFovPolys ??= collectFov(state, 'p0', viewTeam, false).teamFovPolys);

      if (kind === 'fire' || kind === 'shot') {
        if (!visible) continue;
        const wId = ev.weaponId ?? ev.weapon;
        const w = getWeapon(wId);
        const angle = ev.angle ?? 0;
        const isAmpedSentinel = (wId === 'sentinel' || wId === 'sniper') && !!ev.amped;
        const size = (wId === 'peacekeeper' || wId === 'shotgun') ? 21
          : (wId === 'sentinel' || wId === 'sniper') ? (isAmpedSentinel ? 28 : 23)
          : (wId === 'devotion') ? (15 + Math.round((ev.spin ?? 0) * 6))
          : (wId === 'r99' || wId === 'smg') ? 11 : 15;
        const flashColor = isAmpedSentinel ? (w.ampedColor ?? '#38e8ff') : (w.color ?? '#fde047');
        spawnMuzzleFlash(ex, ey, angle, flashColor, size);
      } else if (kind === 'barrier') {
        if (!visible) continue;
        const glass = state.map.barriers[ev.barrierIndex].kind === 'glass';
        if (glass && ev.op === 'break') spawnShieldCrack(ex, ey, false);
        else if (ev.op === 'hit' || ev.op === 'break') spawnHitSparks(ex, ey, glass, !glass);
      } else if (kind === 'ampReady') {
        if (!visible) continue;
        rings.push({ x: ex, y: ey, r0: 12, r1: 58, color: '#38e8ff', width: 3.5, age: 0, life: 0.42 });
        rings.push({ x: ex, y: ey, r0: 6, r1: 36, color: '#ffffff', width: 2.2, age: 0, life: 0.28 });
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          particles.push({
            x: ex + Math.cos(a) * 14,
            y: ey + Math.sin(a) * 14,
            vx: Math.cos(a) * 95,
            vy: Math.sin(a) * 95,
            size: 6,
            palette: 'shield',
            color: '#38e8ff',
            age: 0,
            life: 0.34,
            drag: 0.9,
          });
        }
      } else if (kind === 'hit' || kind === 'damage') {
        if (!visible) continue;
        const dmg = Math.round(ev.damage ?? ev.amount ?? 0);
        const shieldDmg = ev.shieldDamage ?? ev.shieldDmg ?? (ev.hitShield ? dmg : 0);
        const hpDmg = ev.hpDamage ?? ev.hpDmg ?? (ev.hitShield ? 0 : dmg);
        const isShield = shieldDmg > 0 && hpDmg <= 0;
        const victimTank = ev.targetIndex != null ? state.tanks?.[ev.targetIndex] : (ev.targetSide != null ? state.tanks?.[ev.targetSide] : null);
        const targetMaxSh = ev.maxShield ?? victimTank?.maxShield ?? state.rules?.vitals?.maxShield ?? 50;
        const isWhite = targetMaxSh <= 50;
        if (!damageOnly) spawnHitSparks(ex, ey, isShield || shieldDmg > 0, !!ev.amped, isWhite);
        addDamageNumber(ev, dmg, tick, getWeaponId(state.tanks?.[ev.ownerIndex]) === 'peacekeeper');
        if (humanIdx != null && ev.ownerIndex === humanIdx) {
          const tKey = ev.targetIndex ?? ev.targetId;
          const isCrackHit = crackedTarget != null && crackedTarget === tKey;
          if (isCrackHit) crackedTarget = null;
          hitMarker.age = 0;
          hitMarker.life = isCrackHit ? 0.22 : 0.14;
          hitMarker.heavy = isCrackHit;
          hitMarker.color = isCrackHit
            ? (isWhite ? '#ffffff' : '#c2f5ff')
            : ev.amped ? '#fde047' : (isShield ? (isWhite ? '#edf3ff' : '#57ccff') : '#ff6b57');
        }
      } else if (kind === 'ringDmg') {
        if (!visible) continue;
        addDamageNumber(ev, Math.round(ev.damage ?? 0), tick);
      } else if (kind === 'smoke') {
        rings.push({ x: ex, y: ey, r0: 14, r1: ev.radius ?? 105, color: 'rgba(186,204,220,0.68)', width: 3.5, age: 0, life: 0.35 });
      } else if (kind === 'crack' || kind === 'shieldCrack') {
        if (!visible) continue;
        const crackTank = ev.tankIndex != null ? state.tanks?.[ev.tankIndex] : (ev.side != null && ev.targetId == null ? state.tanks?.[ev.side] : null);
        const crackMaxSh = ev.maxShield ?? crackTank?.maxShield ?? state.rules?.vitals?.maxShield ?? 50;
        const isWhite = crackMaxSh <= 50;
        spawnShieldCrack(ex, ey, isWhite);
        crackedTarget = ev.targetIndex ?? ev.targetId ?? null;
        floatTexts.push({
          x: ex,
          y: ey - 34,
          vy: -34,
          text: 'CRACK!',
          color: isWhite ? '#ffffff' : '#c2f5ff',
          size: 16,
          age: 0,
          life: 0.78,
        });
      } else if (kind === 'healDone' || kind === 'heal_done') {
        if (!visible) continue;
        const healTank = ev.tankIndex != null ? state.tanks?.[ev.tankIndex] : state.tanks?.[ev.side ?? 0];
        const healMaxSh = healTank?.maxShield ?? state.rules?.vitals?.maxShield ?? 50;
        spawnHealRing(ex, ey, ev.healKind ?? ev.item, healMaxSh <= 50);
      } else if (kind === 'scan') {
        scans.push({
          x: ex,
          y: ey,
          angle: ev.angle ?? 0,
          coneDeg: ev.coneDeg ?? HEROES?.bloodhound?.params?.scanConeDeg ?? 120,
          maxRange: ev.range ?? HEROES?.bloodhound?.params?.scanRange ?? 620,
          age: 0,
          life: 0.85,
        });
      } else if (kind === 'dash') {
        if (!visible) continue;
        rings.push({ x: ex, y: ey, r0: 8, r1: 38, color: '#57ccff', width: 3, age: 0, life: 0.24 });
      } else if (kind === 'slide') {
        if (!visible) continue;
        for (let i = 0; i < 6; i++) {
          const a = Math.random() * Math.PI * 2;
          particles.push({
            x: ex, y: ey,
            vx: Math.cos(a) * (40 + Math.random() * 65),
            vy: Math.sin(a) * (40 + Math.random() * 65),
            size: 6,
            palette: 'flat',
            color: '#b9d7e3',
            age: 0,
            life: 0.22,
            drag: 0.88,
          });
        }
      } else if (kind === 'kill' || kind === 'death') {
        spawnKillBurst(ex, ey, ev.victimTeam ?? ev.victimSide ?? ev.side ?? 0, ev.targetId != null);
        if (humanIdx != null && (ev.killerIndex === humanIdx || ev.ownerIndex === humanIdx)) {
          hitMarker.age = 0;
          hitMarker.life = 0.24;
          hitMarker.heavy = true;
          hitMarker.color = '#fde047';
        }
      }
    }
  }

  function updateVfx(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const damp = Math.pow(p.drag, dt * 60);
      p.vx *= damp;
      p.vy *= damp;
    }

    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.age += dt;
      if (s.age >= s.life) {
        shards.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= Math.pow(0.91, dt * 60);
      s.vy *= Math.pow(0.91, dt * 60);
    }

    for (let i = floatTexts.length - 1; i >= 0; i--) {
      const f = floatTexts[i];
      f.age += dt;
      if (f.age >= f.life) {
        floatTexts.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      f.vy *= Math.pow(0.94, dt * 60);
    }

    for (let i = rings.length - 1; i >= 0; i--) {
      rings[i].age += dt;
      if (rings[i].age >= rings[i].life) rings.splice(i, 1);
    }

    for (let i = flashes.length - 1; i >= 0; i--) {
      flashes[i].age += dt;
      if (flashes[i].age >= flashes[i].life) flashes.splice(i, 1);
    }

    for (let i = scans.length - 1; i >= 0; i--) {
      scans[i].age += dt;
      if (scans[i].age >= scans[i].life) scans.splice(i, 1);
    }

    for (let i = slideTrails.length - 1; i >= 0; i--) {
      slideTrails[i].age += dt;
      if (slideTrails[i].age >= slideTrails[i].life) slideTrails.splice(i, 1);
    }

    if (hitMarker.age < hitMarker.life) {
      hitMarker.age += dt;
    }
  }

  function drawFootprints(state, viewMode, viewTeam) {
    const prints = state.footprints;
    if (!prints || prints.length === 0) return;
    const teamHounds = (state.tanks || []).filter(
      (t) => t?.alive && getTeam(t) === viewTeam && (t.heroId ?? t.hero) === 'bloodhound'
    );
    const showPrints = viewMode === 'god' || teamHounds.length > 0;
    if (!showPrints) return;

    const defaultMaxAge = HEROES?.bloodhound?.params?.footprintMaxAgeTicks ?? 120;
    const tick = state.tick ?? 0;

    for (const fp of prints) {
      if (viewMode === 'p0') {
        if (getTeam(fp) === viewTeam) continue;
        let inRange = false;
        for (const h of teamHounds) {
          if (Math.hypot(fp.x - h.x, fp.y - h.y) <= 400) {
            inRange = true;
            break;
          }
        }
        if (!inRange) continue;
      }
      const maxAge = fp.maxAgeTicks ?? defaultMaxAge;
      const age = fp.ageTicks != null ? fp.ageTicks : (tick - (fp.tick ?? tick));
      const ratio = clamp(1 - age / maxAge, 0, 1);
      if (ratio <= 0.02) continue;

      ctx.save();
      ctx.translate(Math.round(fp.x), Math.round(fp.y));
      ctx.rotate(fp.angle ?? 0);
      ctx.globalAlpha = ratio * 0.85;

      // Pixel-art twin tread tracks in Bloodhound crimson-orange
      rect(ctx, -6, -8, 10, 4, INK);
      rect(ctx, -6, 4, 10, 4, INK);
      rect(ctx, -4, -7, 6, 2, '#f6553d');
      rect(ctx, -4, 5, 6, 2, '#f6553d');
      rect(ctx, 2, -2, 4, 4, '#ffdec1');
      ctx.restore();
    }
  }

  function drawGodFovCones(state, fovPolys) {
    if (!state.tanks) return;
    const isSquad = state.tanks.length > 2;
    for (let i = 0; i < state.tanks.length; i++) {
      const t = state.tanks[i];
      const poly = fovPolys[i];
      if (!t?.alive || !poly || poly.length < 3) continue;
      const team = getTeam(t);
      const sm = SIDE_META[team] ?? SIDE_META[0];

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let k = 1; k < poly.length; k++) {
        ctx.lineTo(poly[k].x, poly[k].y);
      }
      ctx.closePath();

      ctx.fillStyle = isSquad
        ? (team === 0 ? 'rgba(87, 204, 255, 0.042)' : 'rgba(255, 134, 98, 0.042)')
        : sm.fovFill;
      ctx.fill();
      ctx.strokeStyle = isSquad
        ? (team === 0 ? 'rgba(194, 245, 255, 0.08)' : 'rgba(255, 222, 193, 0.08)')
        : sm.fovEdge;
      ctx.lineWidth = isSquad ? 1.1 : 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawSounds(state, viewMode, viewTeam) {
    const sounds = state.sounds;
    if (!sounds || sounds.length === 0) return;
    const defaultMaxDur = state.rules?.vision?.soundDurationTicks ?? 18;
    const listeners = viewMode === 'p0'
      ? (state.tanks || []).filter((t) => t?.alive && getTeam(t) === viewTeam)
      : null;

    for (const s of sounds) {
      if (viewMode === 'p0') {
        if (getTeam(s) === viewTeam) continue;
        if (s.range != null && listeners && listeners.length > 0) {
          let audible = false;
          for (const l of listeners) {
            if (Math.hypot(s.x - l.x, s.y - l.y) <= s.range) {
              audible = true;
              break;
            }
          }
          if (!audible) continue;
        }
      }
      const maxTicks = s.maxTicks ?? defaultMaxDur;
      const ticksLeft = s.ticksLeft ?? 0;
      const t = clamp(1 - ticksLeft / Math.max(1, maxTicks), 0, 1);
      if (t >= 1) continue;

      const kind = s.kind ?? s.type ?? 'fire';
      const color = kind === 'fire' ? '#fde047'
        : kind === 'heal' ? '#4ade80'
        : kind === 'slide' ? '#57ccff'
        : kind === 'tactical' ? '#d8b4fe'
        : '#cbd5e1';
      const maxR = kind === 'fire' ? 50 : kind === 'tactical' ? 42 : kind === 'slide' ? 36 : 28;
      const r = 8 + t * maxR;

      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.6;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash(kind === 'fire' ? [] : [6, 4]);
      ctx.beginPath();
      ctx.arc(Math.round(s.x), Math.round(s.y), r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawPixelPuff(cx, cy, r, coreCol, midCol, edgeCol) {
    // Stepped 2px octagonal pixel puff matching S2 art.js bush/cloud silhouette
    const x = Math.round(cx);
    const y = Math.round(cy);
    const rr = Math.round(r);
    const r7 = Math.round(rr * 0.72);
    rect(ctx, x - rr, y - r7, rr * 2, r7 * 2, edgeCol);
    rect(ctx, x - r7, y - rr, r7 * 2, rr * 2, edgeCol);
    const m = Math.round(rr * 0.84);
    const m7 = Math.round(rr * 0.58);
    rect(ctx, x - m, y - m7, m * 2, m7 * 2, midCol);
    rect(ctx, x - m7, y - m, m7 * 2, m * 2, midCol);
    const c = Math.round(rr * 0.56);
    rect(ctx, x - c, y - c - 2, c * 2, Math.round(c * 1.4), coreCol);
  }

  function drawBarriers(barriers, dt) {
    // The two sluice actuators share a buried circuit until either gate is breached.
    const linked = barriers.filter(b => b.link === 'sluice' && b.hp > 0);
    if (linked.length === 2) {
      const [a, b] = linked;
      const x = a.x + a.w / 2, y = a.y + a.h / 2;
      const endX = b.x + b.w / 2, endY = b.y + b.h / 2;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo((x + endX) / 2, y);
      ctx.lineTo((x + endX) / 2, endY);
      ctx.lineTo(endX, endY);
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#16273899';
      ctx.stroke();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#a5ffcf';
      ctx.setLineDash([13, 10]);
      ctx.stroke();
      ctx.restore();
    }

    for (const b of barriers) {
      const len = Math.max(b.w, b.h), t = Math.min(b.w, b.h);
      const glass = b.kind === 'glass';
      ctx.save();
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
      if (b.angle) ctx.rotate(b.angle);
      if (b.h > b.w) ctx.rotate(Math.PI / 2);
      ctx.translate(-len / 2, -t / 2);
      if (b.hp <= 0) {
        for (let i = 0; i < 7; ++i) {
          const x = (i + .5) * len / 7, y = (i * 19) % t;
          rect(ctx, x, y, 9, 7, glass ? '#a0f3ff9c' : '#382e2f97');
          rect(ctx, x - 4, y + 4, 7, 5, glass ? '#48bde4a4' : '#854434c0');
        }
        ctx.restore();
        continue;
      }

      if (glass) {
        rect(ctx, 0, 0, len, t, '#16d4f492');
        rect(ctx, 0, 0, len, 5, '#acfaff');
        rect(ctx, 0, t - 5, len, 5, '#4ce9ff');
        ctx.strokeStyle = '#dbfeff';
        ctx.lineWidth = 5;
        ctx.beginPath();
        for (const x of [len / 2 - 16, len / 2]) {
          ctx.moveTo(x, t - 4);
          ctx.lineTo(x + 14, 4);
        }
        ctx.stroke();
      } else {
        const goal = b.open ? 1 : 0;
        const slide = doorSlides.get(b) ?? goal;
        const next = slide + clamp(goal - slide, -dt * 9, dt * 9);
        doorSlides.set(b, next);
        const leaf = len * .5 * (1 - next);
        for (const side of [1, -1]) {
          ctx.save();
          if (side < 0) { ctx.translate(len, 0); ctx.scale(-1, 1); }
          if (leaf > 8) {
            rect(ctx, 0, -2, leaf, t + 4, '#161e2a');
            rect(ctx, 0, 0, leaf - 3, t, '#d64e42');
            rect(ctx, 0, 0, leaf - 3, 4, '#ff9579');
            if (leaf > 36) {
              ctx.beginPath();
              ctx.moveTo(leaf - 28, 5);
              ctx.lineTo(leaf - 16, t / 2);
              ctx.lineTo(leaf - 28, t - 5);
              ctx.lineWidth = 6;
              ctx.strokeStyle = '#fff0d9';
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }
      const light = glass ? '#9cf6ff' : b.open ? '#63ffb2' : '#ff997c';
      for (const end of [0, len - 14]) {
        rect(ctx, end, -4, 14, t + 8, '#11202d');
        rect(ctx, end + 2, 0, 10, t, light);
      }
      if (!b.open && b.hp < b.maxHp) {
        const count = b.hp > b.maxHp * .5 ? 1 : 3;
        ctx.beginPath();
        for (let i = 0; i < count; ++i) {
          const x = len * [.37, .66, .82][i];
          ctx.moveTo(x - 9, 0);
          ctx.lineTo(x + 4, t * .44);
          ctx.lineTo(x - 6, t * .63);
          ctx.lineTo(x + 6, t);
          ctx.moveTo(x + 4, t * .44);
          ctx.lineTo(x + 18, t * .28);
        }
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#153345';
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#edfaff';
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawGadgetsAndFields(state, teamFovPolys, isFogView, viewTeam) {
    // 1. Rampart AmpWalls, Ash Snares, Bangalore Smoke Canisters
    const gadgets = state.gadgets || [];
    for (const g of gadgets) {
      const kind = g.kind ?? g.type;

      if (kind === 'ampwall') {
        const halfW = Math.round((g.width ?? 74) * 0.5);
        const hp = g.hp ?? 90;
        const maxHp = g.maxHp ?? HEROES?.rampart?.params?.wallHp ?? 90;
        const hpRatio = clamp(hp / maxHp, 0, 1);

        ctx.save();
        ctx.translate(Math.round(g.x), Math.round(g.y));
        ctx.rotate(g.angle ?? 0);

        // Energy forward glow field
        rect(ctx, 2, -halfW + 2, 12, halfW * 2 - 4, 'rgba(87, 204, 255, 0.22)');

        // S2 pixel-outlined steel barricade base
        rect(ctx, -8, -halfW - 2, 12, halfW * 2 + 4, INK);
        rect(ctx, -6, -halfW, 8, halfW * 2, '#496073');
        rect(ctx, -6, -halfW, 3, halfW * 2, '#8fb0c4');
        // End-cap clamps
        rect(ctx, -8, -halfW - 2, 12, 8, '#1d2d3e');
        rect(ctx, -8, halfW - 6, 12, 8, '#1d2d3e');

        // Bright pixel cyan energy barrier strip
        rect(ctx, 2, -halfW + 2, 4, halfW * 2 - 4, '#238dff');
        rect(ctx, 3, -halfW + 4, 2, halfW * 2 - 8, '#c2f5ff');

        // One-way golden pixel chevrons pointing +X (amped shot direction)
        for (let y = -halfW + 14; y <= halfW - 14; y += 18) {
          rect(ctx, 7, y - 4, 3, 2, '#fde047');
          rect(ctx, 9, y - 2, 3, 4, '#fde047');
          rect(ctx, 7, y + 2, 3, 2, '#fde047');
        }
        ctx.restore();

        // Pixel-outlined compact HP bar
        const bw = 42;
        const bx = Math.round(g.x - bw * 0.5);
        const by = Math.round(g.y - 26);
        rect(ctx, bx - 2, by - 2, bw + 4, 8, INK);
        rect(ctx, bx, by, bw, 4, '#1b2b3a');
        rect(ctx, bx, by, Math.round(bw * hpRatio), 4, hpRatio > 0.35 ? '#57ccff' : '#f6553d');
      } else if (kind === 'smokeCanister') {
        if (isFogView && getTeam(g) !== viewTeam && !isPointVisibleToPolys(g.x, g.y, teamFovPolys)) {
          continue;
        }
        const a = Math.atan2(g.vy || 0, g.vx || 1);
        ctx.save();
        ctx.translate(Math.round(g.x), Math.round(g.y));
        ctx.rotate(a);
        rect(ctx, -8, -5, 16, 10, INK);
        rect(ctx, -6, -3, 12, 6, '#f6553d');
        rect(ctx, -4, -3, 6, 2, '#ffdec1');
        rect(ctx, -16, -2, 8, 4, 'rgba(203, 213, 225, 0.7)');
        ctx.restore();
      } else if (kind === 'snare') {
        const radius = g.radius ?? HEROES?.ash?.params?.snareRadius ?? 75;
        const armed = g.phase ? (g.phase !== 'flying') : (g.armed !== false && !g.flying);
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 12);

        if (isFogView && getTeam(g) !== viewTeam && !isCircleVisibleToPolys(g.x, g.y, 24, teamFovPolys)) {
          continue;
        }

        ctx.save();
        if (armed) {
          ctx.fillStyle = 'rgba(87, 204, 255, 0.09)';
          ctx.beginPath();
          ctx.arc(g.x, g.y, radius, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = `rgba(194, 245, 255, ${0.42 + pulse * 0.28})`;
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.arc(g.x, g.y, radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Pixel-art crackling electric anchor core
        const gx = Math.round(g.x);
        const gy = Math.round(g.y);
        rect(ctx, gx - 8, gy - 8, 16, 16, INK);
        rect(ctx, gx - 6, gy - 6, 12, 12, '#238dff');
        rect(ctx, gx - 4, gy - 4, 8, 8, '#57ccff');
        rect(ctx, gx - 2, gy - 2, 4, 4, '#ffffff');

        // Mini pixel arcs around core
        for (let i = 0; i < 4; i++) {
          const a = elapsed * 7 + i * (Math.PI / 2);
          rect(ctx, Math.round(gx + Math.cos(a) * 11) - 2, Math.round(gy + Math.sin(a) * 11) - 2, 4, 4, '#c2f5ff');
        }

        const tetheredIdx = g.targetIndex ?? g.tetheredIndex ?? g.tetheredSide ?? g.targetSide ?? g.snaredSide;
        let tetheredVictim = (tetheredIdx != null && state.tanks?.[tetheredIdx]?.alive)
          ? state.tanks[tetheredIdx]
          : null;
        if (!tetheredVictim && g.targetId && Array.isArray(state.targets)) {
          const tv = state.targets.find((t) => t.id === g.targetId && t.alive !== false);
          if (tv) tetheredVictim = tv;
        }
        if (tetheredVictim) {
          drawLightningArc(g.x, g.y, tetheredVictim.x, tetheredVictim.y, '#57ccff', 3);
          drawLightningArc(g.x, g.y, tetheredVictim.x, tetheredVictim.y, '#ffffff', 1.4);
        }
        ctx.restore();
      }
    }

    // 2. Gibraltar Dome & Bangalore Pixel Smoke fields
    const fields = state.fields || [];
    for (const f of fields) {
      const kind = f.kind ?? f.type;
      const r = f.radius ?? 105;
      const lifeRatio = f.maxTicks ? clamp((f.ticksLeft ?? f.maxTicks) / f.maxTicks, 0, 1) : 1;

      if (kind === 'dome') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5);
        ctx.save();
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(35, 141, 255, 0.13)';
        ctx.fill();

        // Segmented hexagonal energy grid inside dome
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = `rgba(194, 245, 255, ${0.14 + pulse * 0.06})`;
        ctx.lineWidth = 1.2;
        const hexR = 24;
        const dx = hexR * 1.5;
        const dy = hexR * Math.sqrt(3);
        const startX = Math.floor((f.x - r) / dx) * dx;
        const startY = Math.floor((f.y - r) / dy) * dy;
        ctx.beginPath();
        for (let gx = startX; gx <= f.x + r + dx; gx += dx) {
          const colIdx = Math.round(gx / dx);
          const yOff = (colIdx & 1) ? dy * 0.5 : 0;
          for (let gy = startY; gy <= f.y + r + dy; gy += dy) {
            const cx = gx;
            const cy = gy + yOff;
            for (let k = 0; k < 6; k++) {
              const a = (k * Math.PI) / 3;
              const px = cx + Math.cos(a) * hexR;
              const py = cy + Math.sin(a) * hexR;
              if (k === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
          }
        }
        ctx.stroke();
        ctx.restore();

        // Crisp ink + glowing cyan perimeter ring
        ctx.strokeStyle = INK;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#57ccff';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
        ctx.stroke();

        // Rotating inner segmented ring
        ctx.strokeStyle = '#c2f5ff';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([14, 10]);
        ctx.beginPath();
        ctx.arc(f.x, f.y, r - 6, elapsed * 0.6, elapsed * 0.6 + Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Pixel emitter pad in center
        const fx = Math.round(f.x);
        const fy = Math.round(f.y);
        rect(ctx, fx - 8, fy - 8, 16, 16, INK);
        rect(ctx, fx - 6, fy - 6, 12, 12, '#205ab7');
        rect(ctx, fx - 4, fy - 4, 8, 8, '#57ccff');
        rect(ctx, fx - 2, fy - 2, 4, 4, '#c2f5ff');

        if (lifeRatio < 0.999) {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(fx, fy, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
          ctx.stroke();
        }
        ctx.restore();
      } else if (kind === 'smoke') {
        const fade = lifeRatio < 0.18 ? lifeRatio / 0.18 : 1;
        const seed = (f.id ?? 1) * 1.7 + (f.x * 0.013);
        ctx.save();
        ctx.globalAlpha = fade * 0.88;

        // Stepped S2 pixel-art smoke cloud cluster
        drawPixelPuff(f.x, f.y, r * 0.96, '#94a8bc', '#64798e', '#334456');
        for (let i = 0; i < 6; i++) {
          const ang = seed + i * 1.05 + elapsed * (i % 2 === 0 ? 0.16 : -0.12);
          const dist = r * (0.34 + (i % 3) * 0.11);
          const px = f.x + Math.cos(ang) * dist;
          const py = f.y + Math.sin(ang) * dist;
          const pr = r * (0.42 + (i % 2) * 0.1);
          drawPixelPuff(px, py, pr, '#b8cadb', '#7e93a8', '#465a6e');
        }

        // Crisp tactical LOS-block dashed ring
        ctx.strokeStyle = 'rgba(203, 219, 232, 0.35)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(f.x, f.y, r - 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }
  }

  function drawLightningArc(x1, y1, x2, y2, color, width) {
    const segs = 7;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const jitter = Math.sin(elapsed * 42 + i * 3.7) * 8;
      ctx.lineTo(x1 + dx * t + nx * jitter, y1 + dy * t + ny * jitter);
    }
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawSlideTrails() {
    for (const st of slideTrails) {
      const alpha = (1 - st.age / st.life) * 0.55;
      const speed = Math.hypot(st.vx, st.vy) || 1;
      const ux = st.vx / speed;
      const uy = st.vy / speed;
      const px = -uy;
      const py = ux;
      const sm = SIDE_META[st.side] ?? SIDE_META[0];

      ctx.save();
      ctx.globalAlpha = alpha;
      for (const off of [-12, 0, 12]) {
        const sx = Math.round(st.x + px * off - ux * 10);
        const sy = Math.round(st.y + py * off - uy * 10);
        rect(ctx, sx - 3, sy - 3, 6, 6, sm.main);
        const sx2 = Math.round(sx - ux * 12);
        const sy2 = Math.round(sy - uy * 12);
        rect(ctx, sx2 - 2, sy2 - 2, 4, 4, sm.pal[4]);
      }
      ctx.restore();
    }
  }

  function drawPixelWeaponBarrel(weaponId, pal, weaponColor, tank = null) {
    const [, shadow, base, light, shine] = pal;
    const box = (x, y, w, h, c) => rect(ctx, x, y, w, h, c);

    if (weaponId === 'sentinel' || weaponId === 'sniper') {
      // Sentinel: extra-long precision rail sniper with side charge coils
      const isAmped = (tank?.sentinelAmpTicks ?? 0) > 0;
      const isCharging = !!(tank?.ampChannel && (typeof tank.ampChannel === 'number' ? tank.ampChannel > 0 : (tank.ampChannel.ticksLeft ?? 0) > 0));
      const coilCol = (isAmped || isCharging) ? '#38e8ff' : weaponColor;

      box(2, -5, 40, 10, INK);
      box(34, -6, 10, 12, INK);
      box(6, -3, 30, 6, shadow);
      box(8, -3, 28, 2, light);
      box(36, -4, 6, 8, base);
      box(36, -4, 6, 2, shine);
      // Parallel side energy rail coils
      box(12, -5, 20, 2, coilCol);
      box(12, 3, 20, 2, coilCol);

      // Crackling electric-cyan arcs on barrel when amped or charging
      if (isAmped || isCharging) {
        const pulse = 0.55 + 0.45 * Math.sin(elapsed * 26);
        ctx.save();
        ctx.globalAlpha = isAmped ? (0.72 + 0.28 * pulse) : (0.45 + 0.35 * pulse);
        box(38, -3, 6, 6, '#38e8ff');
        box(40, -1, 4, 2, '#ffffff');
        // Jagged electric lightning arcs hugging the rail barrel
        ctx.strokeStyle = '#38e8ff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(10, -5);
        for (let x = 14; x <= 40; x += 6) {
          const j = Math.sin(elapsed * 48 + x * 0.9) * 4.5;
          ctx.lineTo(x, (x % 12 === 0 ? -4 : 4) + j * 0.5);
        }
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.0;
        ctx.stroke();
        ctx.restore();
      }
    } else if (weaponId === 'peacekeeper' || weaponId === 'shotgun') {
      // Peacekeeper: wide twin-prong lever-action energy choke fork
      const choke = clamp(tank?.choke ?? 0, 0, 1);
      const railCol = choke > 0.08 ? '#38e8ff' : weaponColor;

      box(2, -7, 25, 14, INK);
      box(22, -8, 10, 16, INK);
      box(6, -5, 18, 10, shadow);
      box(8, -5, 16, 3, light);
      // Iconic Peacekeeper twin choke prongs
      box(24, -7, 6, 5, base);
      box(24, 2, 6, 5, base);
      box(26, -6, 4, 3, railCol);
      box(26, 3, 4, 3, railCol);
      // Central choke emitter gap glow
      if (choke > 0.04) {
        ctx.save();
        ctx.globalAlpha = 0.35 + choke * 0.65;
        box(24, -2, 6, 4, '#38e8ff');
        box(26, -1, 4, 2, '#ffffff');
        ctx.restore();
      }
    } else if (weaponId === 'r99' || weaponId === 'smg') {
      // R-99: compact rapid SMG barrel with bright gold cooling vents & shroud
      box(2, -5, 24, 10, INK);
      box(6, -3, 18, 6, shadow);
      box(8, -3, 16, 2, light);
      box(11, -3, 3, 2, weaponColor);
      box(16, -3, 3, 2, weaponColor);
      box(21, -3, 3, 2, weaponColor);
      box(24, -4, 4, 8, base);
      box(24, -4, 4, 2, shine);
    } else if (weaponId === 'devotion') {
      // Devotion: heavy reinforced plasma LMG shroud with triple capacitor fins & spin heat glow
      const spin = clamp(tank?.spin ?? 0, 0, 1);
      if (spin > 0.04) {
        ctx.save();
        const flicker = 0.7 + 0.3 * Math.sin(elapsed * (18 + spin * 42));
        const glowCol = spin > 0.65 ? '#facc15' : '#34d399';
        const hotCol = spin > 0.75 ? '#fb923c' : '#fde047';
        ctx.globalAlpha = (0.22 + spin * 0.55) * flicker;
        box(8, -10, 28, 20, glowCol);
        ctx.globalAlpha = (0.35 + spin * 0.6) * flicker;
        box(14, -8, 22, 16, hotCol);
        ctx.restore();
      }

      box(2, -7, 32, 14, INK);
      box(28, -6, 8, 12, INK);
      box(6, -5, 24, 10, shadow);
      box(8, -5, 22, 3, light);
      // Triple energy capacitor fins (intensify emerald -> amber-gold with spin)
      const finCol = spin > 0.7 ? '#fb923c' : spin > 0.35 ? '#facc15' : weaponColor;
      box(10, -6, 4, 12, finCol);
      box(17, -6, 4, 12, finCol);
      box(24, -6, 4, 12, finCol);
      // Rotary muzzle block
      box(30, -4, 5, 8, base);
      box(30, -4, 5, 2, spin > 0.5 ? '#fef9c3' : shine);
    } else {
      // Flatline (heavy bullpup AR) & fallback AR silhouette
      box(0, -6, 31, 12, INK);
      box(24, -7, 9, 14, INK);
      box(5, -4, 22, 8, shadow);
      box(7, -4, 20, 3, light);
      // Twin side rail trim in Flatline cyan
      box(10, -4, 12, 2, weaponColor);
      box(10, 2, 12, 2, weaponColor);
      // Angled heavy compensator muzzle
      box(26, -5, 5, 10, base);
      box(26, -5, 5, 3, shine);
    }
  }

  function drawEliminatedTank(tank) {
    const team = getTeam(tank);
    const sm = SIDE_META[team] ?? SIDE_META[0];
    const hero = getHero(tank);
    const heroPal = (Array.isArray(hero.palette) && hero.palette.length >= 5) ? hero.palette : sm.pal;
    const tx = Math.round(tank.x);
    const ty = Math.round(tank.y);

    ctx.save();
    // Subtle charred deck scorch mark
    ctx.globalAlpha = 0.55;
    rect(ctx, tx - 18, ty - 14, 36, 28, '#0c141d');
    rect(ctx, tx - 14, ty - 18, 28, 36, '#0c141d');

    // Crisp S2 pixel-art Death Box / KO Marker (darkened hero-colored chassis + team stripe)
    ctx.globalAlpha = 0.88;
    rect(ctx, tx - 13, ty - 10, 26, 20, INK);
    rect(ctx, tx - 11, ty - 8, 22, 16, heroPal[0]);
    rect(ctx, tx - 11, ty - 8, 22, 3, heroPal[1]);
    // Team faction stripe across death box
    rect(ctx, tx - 11, ty + 3, 22, 4, sm.factionBase);
    rect(ctx, tx - 11, ty + 3, 22, 1, sm.factionHighlight);
    // Crisp KO pixel X emblem in center
    rect(ctx, tx - 4, ty - 5, 2, 2, '#94a3b8');
    rect(ctx, tx + 2, ty - 5, 2, 2, '#94a3b8');
    rect(ctx, tx - 2, ty - 3, 4, 2, '#cbd5e1');
    rect(ctx, tx - 4, ty - 1, 2, 2, '#94a3b8');
    rect(ctx, tx + 2, ty - 1, 2, 2, '#94a3b8');
    ctx.restore();
  }

  function drawHeroHull(heroId, pal, outlineCol, velSpd, treadShift) {
    const [deep, shadow, base, light, shine] = pal;
    const box = (x, y, w, h, c) => rect(ctx, x, y, w, h, c);

    // Base S2 pixel tracks & metallic tread blocks (shared visual footprint)
    for (const edge of [-19, 8]) {
      box(-18, edge, 36, 11, outlineCol);
      box(-20, edge + 2, 40, 7, outlineCol);
      for (let a = -16; a < 18; a += 6) {
        const ax = a + (velSpd > 15 ? (treadShift > 2 ? 2 : 0) : 0);
        if (ax > 14) continue;
        box(ax, edge + 2, 4, 7, '#465063');
        box(ax, edge + 2, 4, 2, '#86959c');
      }
    }

    if (heroId === 'wraith') {
      // Sleek tapered stealth hull + glowing violet phase seam & rear flank vents
      box(-22, -12, 32, 24, outlineCol);
      box(8, -10, 10, 20, outlineCol);
      box(16, -6, 6, 12, outlineCol);
      // Tapered stealth deck
      box(-20, -10, 28, 20, deep);
      box(-18, -8, 26, 16, shadow);
      box(8, -8, 8, 16, shadow);
      box(14, -4, 6, 8, base);
      box(-14, -6, 26, 12, base);
      // Sharp upper stealth bevel
      box(-18, -10, 26, 2, light);
      box(8, -8, 8, 2, light);
      box(16, -4, 4, 2, shine);
      // Recessed rear flank phase vents with glowing violet slits
      for (const vy of [-10, 6]) {
        box(-18, vy, 14, 4, INK);
        box(-16, vy + 1, 2, 2, shine);
        box(-12, vy + 1, 2, 2, light);
        box(-8, vy + 1, 2, 2, shine);
      }
      // Central glowing void energy seam
      box(-16, -1, 26, 2, light);
      box(-6, -1, 12, 2, shine);
    } else if (heroId === 'ash') {
      // Faceted cyber-simulacrum diamond/beveled plates + twin glowing cyan rear side-thrusters
      box(-20, -14, 40, 28, outlineCol);
      box(18, -10, 4, 20, outlineCol);
      // Faceted base chassis
      box(-18, -12, 36, 24, deep);
      box(-16, -10, 32, 20, shadow);
      // Angular beveled cyber armor panels
      box(-14, -10, 28, 4, light);
      box(-14, 6, 28, 4, base);
      // Central stepped diamond facet plate with stark ink seam & cyan specular bevel
      box(-10, -8, 20, 16, INK);
      box(-8, -6, 16, 12, base);
      box(-6, -8, 12, 16, base);
      box(-6, -6, 12, 4, light);
      box(-4, -4, 8, 2, shine);
      // Forward stark porcelain chin trim
      box(14, -8, 4, 16, '#e2e8f0');
      box(16, -6, 2, 12, '#ffffff');
      // Twin glowing cyan rear side-thrusters
      for (const ty of [-16, 10]) {
        box(-22, ty, 12, 6, outlineCol);
        box(-18, ty + 1, 6, 4, '#475569');
        box(-18, ty + 1, 6, 1, '#94a3b8');
        box(-22, ty + 1, 4, 4, '#06b6d4');
        box(-22, ty + 2, 2, 2, '#cffafe');
      }
    } else if (heroId === 'gibraltar') {
      // Heavy wide armored skirt plates with dark steel rivets + thick reinforced front bumper bar
      box(-20, -17, 38, 34, outlineCol);
      // Heavy wide side armor skirts partially shielding the tracks
      for (const sy of [-15, 9]) {
        box(-18, sy, 34, 6, deep);
        box(-16, sy + 1, 30, 4, base);
        box(-16, sy + 1, 30, 1, light);
        // Visible dark steel rivets along armored skirts
        for (const rx of [-14, -6, 2, 10]) {
          box(rx, sy + 2, 2, 2, INK);
          box(rx, sy + 1, 2, 1, shine);
        }
      }
      // Broad armored center hull deck
      box(-18, -9, 34, 18, shadow);
      box(-14, -7, 26, 14, base);
      box(-14, -7, 26, 3, light);
      // Rear engine grill
      box(-18, -5, 4, 10, INK);
      // Thick reinforced steel front bumper bar
      box(16, -15, 6, 30, outlineCol);
      box(18, -13, 2, 26, '#64748b');
      box(18, -13, 2, 8, '#cbd5e1');
      box(17, -11, 4, 4, light);
      box(17, 7, 4, 4, light);
    } else if (heroId === 'bangalore') {
      // Military pixel-camo diagonal hull pattern (dark olive / emerald / khaki patches)
      box(-22, -14, 43, 28, outlineCol);
      box(-18, -12, 36, 24, deep);
      box(-16, -10, 32, 20, base);
      // Crisp 2px stepped diagonal camo patches
      box(-16, -10, 8, 6, '#1a2e1f');
      box(-10, -6, 8, 6, '#1a2e1f');
      box(-4, -2, 8, 6, '#15803d');
      box(2, 2, 10, 8, '#1a2e1f');
      box(4, -10, 10, 6, '#4d6b3c');
      box(10, -6, 6, 8, '#15803d');
      box(-16, 4, 10, 6, '#4d6b3c');
      box(-2, -10, 6, 4, light);
      box(6, 4, 6, 4, light);
      // Top bevel & rear tactical stowage pack
      box(-16, -11, 30, 2, shine);
      box(-18, -8, 4, 16, INK);
      box(-17, -6, 2, 12, '#475569');
      // Tactical headlights
      box(14, -10, 4, 4, shine);
      box(14, 6, 4, 4, shine);
    } else if (heroId === 'bloodhound') {
      // Dark charcoal chassis + bold crimson tribal chevron stripes across hull
      box(-22, -14, 43, 28, outlineCol);
      box(-18, -12, 36, 24, '#141820');
      box(-16, -10, 32, 20, '#232934');
      box(-16, -10, 32, 3, '#3b4454');
      // Crimson tribal chevron stripes (>>> pointing forward along +X)
      for (const cx of [-12, -2, 8]) {
        box(cx - 2, -10, 4, 4, shadow);
        box(cx, -8, 4, 4, base);
        box(cx + 2, -4, 4, 8, base);
        box(cx + 4, -2, 2, 4, light);
        box(cx, 4, 4, 4, base);
        box(cx - 2, 6, 4, 4, shadow);
      }
      // Flank hunter trim rails
      box(-16, -12, 28, 2, base);
      box(-16, 10, 28, 2, shadow);
      box(14, -8, 4, 3, light);
      box(14, 5, 4, 3, light);
    } else if (heroId === 'rampart') {
      // Welded industrial scrap-armor plates with rivet seams + yellow-black hazard stripe trim
      box(-22, -14, 43, 28, outlineCol);
      box(-18, -12, 36, 24, deep);
      box(-16, -10, 32, 20, base);
      // Bolted gunmetal scrap-armor patch plate (front-left) + magenta welded plate (rear-right)
      box(2, -10, 14, 10, '#475569');
      box(2, -10, 14, 2, '#94a3b8');
      box(-10, -2, 16, 12, shadow);
      box(-8, 0, 12, 8, light);
      // Visible dark weld seam lines + bright rivet dots
      box(0, -10, 2, 20, INK);
      box(-10, -2, 26, 2, INK);
      for (const [rx, ry] of [[4, -8], [12, -8], [4, -4], [12, -4], [-8, 2], [-8, 8], [2, 8]]) {
        box(rx, ry, 2, 2, shine);
      }
      // Yellow-black hazard stripe trim along rear rack & flank guards
      box(-18, -10, 6, 20, INK);
      for (let hy = -10; hy < 10; hy += 4) {
        box(-18, hy, 6, 2, '#fbbf24');
      }
      for (const fy of [-12, 10]) {
        box(-10, fy, 18, 2, INK);
        for (let hx = -10; hx < 8; hx += 6) {
          box(hx, fy, 3, 2, '#fbbf24');
        }
      }
      // Asymmetric scrap headlights
      box(14, -9, 4, 3, '#fef3c7');
      box(14, 6, 4, 3, shine);
    } else {
      // Default S2 5-tone armored hull
      box(-22, -14, 43, 28, outlineCol);
      box(-18, -12, 36, 24, deep);
      box(-16, -10, 32, 18, shadow);
      box(-14, -8, 26, 14, base);
      box(-16, -11, 30, 4, light);
      box(-16, 8, 30, 2, base);
      box(-16, -6, 4, 12, INK);
      box(-10, -11, 10, 3, shine);
      box(-10, 8, 10, 3, light);
      box(12, -10, 4, 4, shine);
      box(12, 6, 4, 4, shine);
    }
  }

  function drawHeroTurret(heroId, pal, outlineCol, isPhasing, heroAccent) {
    const [deep, shadow, base, light, shine] = pal;
    const box = (x, y, w, h, c) => rect(ctx, x, y, w, h, c);

    if (heroId === 'wraith') {
      // Sharp angled stealth chevron turret with rear notch & glowing phase slits
      box(-12, -10, 18, 20, outlineCol);
      box(4, -8, 6, 16, outlineCol);
      box(8, -5, 6, 10, outlineCol);
      // Faceted stealth body
      box(-10, -8, 16, 16, shadow);
      box(-8, -6, 14, 12, base);
      box(4, -6, 6, 12, base);
      box(8, -3, 4, 6, light);
      // Sharp top bevel & rear stealth notch
      box(-8, -8, 14, 3, light);
      box(-6, -8, 8, 2, shine);
      box(-12, -4, 4, 8, INK);
      // Glowing phase optics & void core diamond
      box(4, -5, 4, 2, shine);
      box(4, 3, 4, 2, shine);
      box(-4, -3, 6, 6, deep);
      box(-2, -1, 4, 2, isPhasing ? '#f3e8ff' : shine);
    } else if (heroId === 'ash') {
      // Faceted cyber-hooded turret + stark pale-white porcelain faceplate band on turret front
      box(-11, -10, 22, 20, outlineCol);
      box(-8, -12, 16, 24, outlineCol);
      box(-9, -8, 18, 16, shadow);
      box(-6, -10, 12, 20, base);
      box(-7, -9, 12, 4, light);
      box(-7, -9, 6, 2, shine);
      // Stark pale-white porcelain faceplate mask across turret front
      box(3, -9, 8, 18, INK);
      box(4, -8, 6, 16, '#f8fafc');
      box(4, 2, 6, 6, '#e2e8f0');
      // Piercing glowing cyan simulacrum eye slits in porcelain mask
      box(6, -6, 3, 3, '#06b6d4');
      box(7, -5, 2, 2, '#cffafe');
      box(6, 3, 3, 3, '#06b6d4');
      box(7, 4, 2, 2, '#cffafe');
      // Cyber diamond hatch
      box(-5, -4, 7, 8, deep);
      box(-3, -2, 4, 4, light);
    } else if (heroId === 'gibraltar') {
      // Bulky wide octagonal heavy-shield turret with steel corner bolts
      box(-13, -10, 26, 20, outlineCol);
      box(-10, -13, 20, 26, outlineCol);
      box(-11, -8, 22, 16, deep);
      box(-8, -11, 16, 22, shadow);
      box(-9, -9, 18, 18, base);
      box(-8, -10, 16, 4, light);
      box(-10, -6, 4, 12, light);
      box(-7, -10, 8, 2, shine);
      // Heavy bolted armor crown & corner rivets
      for (const [bx, by] of [[-9, -9], [7, -9], [-9, 7], [7, 7]]) {
        box(bx, by, 2, 2, INK);
      }
      // Bulky octagonal commander cupola
      box(-6, -6, 12, 12, INK);
      box(-4, -4, 8, 8, shadow);
      box(-4, -4, 8, 3, light);
      box(-2, -2, 4, 4, shine);
    } else if (heroId === 'bangalore') {
      // Combat camo turret + twin side-mounted smoke-launcher tubes on turret shoulders
      // Twin shoulder smoke-launcher tubes
      for (const ly of [-14, 10]) {
        box(-6, ly, 12, 4, outlineCol);
        box(-5, ly + 1, 10, 2, '#64748b');
        box(-3, ly + 1, 3, 2, '#fbbf24');
        box(4, ly + 1, 2, 2, '#0f172a');
      }
      // Main military turret
      box(-11, -9, 22, 18, outlineCol);
      box(-8, -11, 16, 22, outlineCol);
      box(-9, -7, 18, 14, shadow);
      box(-6, -9, 14, 18, base);
      // Subtle turret camo patch
      box(-6, -9, 8, 6, '#1a2e1f');
      box(0, 1, 8, 6, '#4d6b3c');
      box(-7, -8, 14, 3, light);
      box(-7, -8, 6, 2, shine);
      // Military hatch
      box(-5, -4, 9, 8, deep);
      box(-3, -2, 5, 4, light);
    } else if (heroId === 'bloodhound') {
      // Dark charcoal hunter-helm turret + wide glowing crimson visor / sonar optics bar
      box(-11, -9, 22, 18, outlineCol);
      box(-8, -12, 16, 24, outlineCol);
      box(-9, -7, 18, 14, '#1c2028');
      box(-6, -10, 14, 20, '#2b313d');
      box(-7, -9, 12, 3, '#475569');
      // Crimson hunter crest ridge along centerline
      box(-8, -3, 12, 6, shadow);
      box(-6, -2, 10, 4, base);
      box(-4, -2, 6, 2, light);
      // Wide glowing crimson visor / sonar optics bar across turret front
      box(3, -10, 8, 20, INK);
      box(4, -8, 6, 16, base);
      box(5, -7, 4, 14, light);
      box(6, -5, 2, 10, shine);
    } else if (heroId === 'rampart') {
      // Welded scrap-armor workshop turret + rear yellow-black hazard bustle
      box(-12, -9, 23, 18, outlineCol);
      box(-8, -11, 17, 22, outlineCol);
      box(-10, -7, 19, 14, shadow);
      box(-6, -9, 14, 18, base);
      // Welded gunmetal armor plate on lower-front cheek
      box(-2, 1, 10, 7, '#475569');
      box(-2, 1, 10, 2, '#94a3b8');
      box(0, 5, 2, 2, shine);
      box(5, 5, 2, 2, shine);
      box(-6, -9, 14, 3, light);
      box(-6, -9, 6, 2, shine);
      // Rear yellow-black hazard bustle strip
      box(-11, -7, 4, 14, INK);
      box(-11, -7, 4, 3, '#fbbf24');
      box(-11, -1, 4, 3, '#fbbf24');
      box(-11, 5, 4, 2, '#fbbf24');
      // Modder hatch
      box(-4, -4, 8, 6, deep);
      box(-2, -3, 4, 4, light);
    } else {
      // Default S2 layered pixel turret
      box(-11, -8, 23, 17, outlineCol);
      box(-8, -11, 17, 23, outlineCol);
      box(-9, -6, 19, 13, shadow);
      box(-6, -9, 14, 18, base);
      box(-7, -8, 14, 4, light);
      box(-9, -5, 4, 9, light);
      box(-7, -8, 6, 2, shine);
      box(-5, -4, 9, 9, deep);
      box(-4, -4, 7, 6, shadow);
      box(-3, -3, 5, 4, isPhasing ? '#d8b4fe' : (heroAccent ?? light));
    }
  }

  function drawTank(tank, state, showVitals, scannedThroughFog = false, isControlled = false, viewTeam = 0) {
    const sm = SIDE_META[getTeam(tank)] ?? SIDE_META[0];
    const hero = getHero(tank);
    const heroId = hero.id;
    const weaponId = getWeaponId(tank);
    const weapon = getWeapon(weaponId);
    const r = getTankRadius(tank, state);

    const isAir = tank.state === 'air' || (tank.airTicks ?? 0) > 0;
    const isSlide = tank.state === 'slide';
    const isCrouch = !!tank.crouching && !isSlide && !isAir;
    const isPhasing = heroId === 'wraith' && !!(tank.phased || tank.phasing || tank.tactical?.phase === 'active');
    const heroPal = (Array.isArray(hero.palette) && hero.palette.length >= 5) ? hero.palette : sm.pal;
    const pal = isPhasing ? PALETTES[2] : heroPal;

    // Jump arc calculation: 1.0 -> 1.20 -> 1.0
    let jumpArc = 0;
    if (isAir) {
      const totalAir = tank.airTotalTicks || state.rules?.move?.airTimeTicks || 11;
      const left = tank.airTicks ?? 0;
      const u = clamp(1 - left / Math.max(1, totalAir), 0, 1);
      jumpArc = Math.sin(u * Math.PI);
    }
    const scaleX = isAir ? (1 + 0.20 * jumpArc) : isSlide ? 1.08 : isCrouch ? 0.90 : 1.0;
    const scaleY = isAir ? (1 + 0.20 * jumpArc) : isSlide ? 0.90 : isCrouch ? 0.90 : 1.0;

    // 1. Wraith phaseTrail pixel ghosts (world space)
    if (heroId === 'wraith' && Array.isArray(tank.phaseTrail) && tank.phaseTrail.length > 0) {
      for (let i = 0; i < tank.phaseTrail.length; i++) {
        const pt = tank.phaseTrail[i];
        const ratio = pt.maxTicks ? clamp((pt.ticksLeft ?? 0) / pt.maxTicks, 0, 1) : ((i + 1) / (tank.phaseTrail.length + 1));
        const sz = Math.round(r * (0.7 + 0.45 * ratio));
        ctx.save();
        ctx.globalAlpha = ratio * 0.42;
        rect(ctx, Math.round(pt.x - sz), Math.round(pt.y - sz), sz * 2, sz * 2, '#a855f7');
        rect(ctx, Math.round(pt.x - sz * 0.6), Math.round(pt.y - sz * 0.6), Math.round(sz * 1.2), Math.round(sz * 1.2), '#d8b4fe');
        ctx.restore();
      }
    }

    // 2. Bangalore Double Time golden pixel speed streaks
    if ((tank.doubleTimeTicks ?? 0) > 0) {
      const spd = Math.hypot(tank.vx || 0, tank.vy || 0);
      if (spd > 25) {
        const ux = tank.vx / spd;
        const uy = tank.vy / spd;
        const px = -uy;
        const py = ux;
        ctx.save();
        for (const off of [-14, -5, 5, 14]) {
          for (let step = 0; step < 3; step++) {
            const d = r * 0.7 + step * 9;
            const gx = Math.round(tank.x + px * off - ux * d);
            const gy = Math.round(tank.y + py * off - uy * d);
            rect(ctx, gx - 2, gy - 2, 4, 4, step === 0 ? '#fef9c3' : '#fde047');
          }
        }
        ctx.restore();
      }
    }

    // 3. Wraith Danger Sense pixel warning halo
    if (heroId === 'wraith' && tank.dangerSense) {
      const p = 0.5 + 0.5 * Math.sin(elapsed * 16);
      const rad = Math.round(r + 10 + p * 3);
      ctx.save();
      ctx.globalAlpha = 0.55 + p * 0.35;
      for (const [dx, dy] of [[0, -rad], [rad, 0], [0, rad], [-rad, 0]]) {
        rect(ctx, Math.round(tank.x + dx) - 3, Math.round(tank.y + dy) - 3, 6, 6, '#d8b4fe');
      }
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 4. S2 Ground drop shadow (offsets & softens along jump arc!)
    const tx = Math.round(tank.x);
    const ty = Math.round(tank.y);
    const velSpd = Math.hypot(tank.vx || 0, tank.vy || 0);
    const hullAngle = (isSlide && velSpd > 20) ? Math.atan2(tank.vy, tank.vx) : (tank.hullAngle ?? tank.angle ?? 0);

    ctx.save();
    ctx.translate(tx + (isAir ? Math.round(8 * jumpArc) : 3), ty + (isAir ? Math.round(14 * jumpArc) : 4));
    ctx.rotate(hullAngle);
    const shScale = isAir ? (1 - jumpArc * 0.14) : 1;
    ctx.scale(shScale, shScale);
    rect(ctx, -20, -20, 42, 42, isAir ? 'rgba(12, 20, 30, 0.34)' : '#101d2877');
    ctx.restore();

    // 4b. Gold human-controlled player highlight ring (unmistakable in 3v3 firefights!)
    if (isControlled) {
      const p = 0.5 + 0.5 * Math.sin(elapsed * 8);
      const ringR = r + 11;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 207, 69, ${0.72 + p * 0.25})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.arc(tx, ty, ringR, elapsed * 0.8, elapsed * 0.8 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // 4 tiny crisp gold compass pips
      for (const [dx, dy] of [[0, -ringR - 3], [ringR + 3, 0], [0, ringR + 3], [-ringR - 3, 0]]) {
        rect(ctx, Math.round(tx + dx) - 2, Math.round(ty + dy) - 2, 4, 4, '#ffcf45');
      }
      ctx.restore();
    }

    // 5. Bloodhound-scanned pixel target brackets
    if (scannedThroughFog || isScannedForTeam(tank, viewTeam)) {
      const p = 0.5 + 0.5 * Math.sin(elapsed * 10);
      const b = Math.round(r + 10);
      ctx.save();
      ctx.globalAlpha = 0.78 + p * 0.22;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = tx + sx * b;
        const cy = ty + sy * b;
        rect(ctx, cx - (sx > 0 ? 10 : 0), cy - (sy > 0 ? 3 : 0), 10, 3, '#f6553d');
        rect(ctx, cx - (sx > 0 ? 3 : 0), cy - (sy > 0 ? 10 : 0), 3, 10, '#f6553d');
      }
      ctx.restore();
    }

    // 6. S2-Style Pixel-Art Tank Hull & Rotating Turret (Hero-distinct materials & silhouettes)
    ctx.save();
    ctx.translate(tx, ty);
    if (isPhasing) ctx.globalAlpha = 0.68;

    const hitFlash = (tank.hitFlashTicks ?? 0) > 0;
    const outlineCol = hitFlash ? '#ffffff' : INK;
    const treadShift = Math.floor((elapsed * (velSpd > 15 ? 18 : 0)) % 6);

    // 6a. Hero-distinct Hull material & silhouette
    ctx.save();
    ctx.rotate(hullAngle);
    ctx.scale(scaleX, scaleY);
    drawHeroHull(heroId, pal, outlineCol, velSpd, treadShift);
    ctx.restore();

    // 6b. Rotating Hero-distinct Turret + Weapon-Distinct Pixel Barrel + Signature Weapon VFX + Gibraltar Gun Shield
    ctx.save();
    ctx.rotate(tank.angle ?? 0);
    ctx.scale(scaleX, scaleY);

    // Subtle tactical ADS laser sight-line (shows live ADS posture for hand-play & spectators)
    const adsP = clamp(tank.adsProgress ?? 0, 0, 1);
    if (adsP > 0.35 && !isPhasing) {
      const isAmpedSent = (weaponId === 'sentinel' || weaponId === 'sniper') && (tank.sentinelAmpTicks ?? 0) > 0;
      const sightLen = (weaponId === 'sentinel' || weaponId === 'sniper')
        ? (90 + adsP * 120)
        : (weaponId === 'peacekeeper' || weaponId === 'shotgun')
          ? (42 + adsP * 44)
          : (50 + adsP * 68);
      const sightCol = isAmpedSent ? '#38e8ff' : (weapon.color ?? '#57ccff');
      ctx.save();
      ctx.globalAlpha = (adsP - 0.25) * 0.42;
      ctx.strokeStyle = sightCol;
      ctx.lineWidth = adsP > 0.85 ? 1.8 : 1.2;
      ctx.beginPath();
      ctx.moveTo(28, 0);
      ctx.lineTo(28 + sightLen, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Peacekeeper converging cyan choke guide lines from muzzle (ADS only)
    if (weaponId === 'peacekeeper' && (tank.choke ?? 0) > 0.04) {
      const choke = clamp(tank.choke, 0, 1);
      const wideHalf = weapon.spreadHalfDeg ?? 11.5;
      const tightHalf = weapon.chokeMinHalfDeg ?? 2.2;
      const halfRad = ((wideHalf + (tightHalf - wideHalf) * choke) * Math.PI) / 180;
      const guideLen = 190 + choke * 70;
      ctx.save();
      ctx.strokeStyle = choke > 0.88 ? 'rgba(194, 245, 255, 0.85)' : `rgba(56, 232, 255, ${0.28 + choke * 0.52})`;
      ctx.lineWidth = choke > 0.88 ? 2.2 : 1.6;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(28, -4);
      ctx.lineTo(28 + Math.cos(-halfRad) * guideLen, -4 + Math.sin(-halfRad) * guideLen);
      ctx.moveTo(28, 4);
      ctx.lineTo(28 + Math.cos(halfRad) * guideLen, 4 + Math.sin(halfRad) * guideLen);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    drawPixelWeaponBarrel(weaponId, pal, weapon.color ?? '#38bdf8', tank);
    drawHeroTurret(heroId, pal, outlineCol, isPhasing, hero.accent);

    // Gibraltar frontal curved pixel-glow Gun Shield arc
    const gsHp = tank.gunShield ?? tank.gunShieldHp ?? 0;
    if (heroId === 'gibraltar' && gsHp > 0 && tank.gunShieldActive !== false) {
      const maxGs = tank.maxGunShield || HEROES?.gibraltar?.params?.gunShieldHp || 25;
      const gsRatio = clamp(gsHp / maxGs, 0.25, 1);
      const halfArc = ((HEROES?.gibraltar?.params?.gunShieldArcDeg ?? 110) * Math.PI / 180) * 0.5;
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, -halfArc, halfArc);
      ctx.stroke();

      ctx.strokeStyle = `rgba(87, 204, 255, ${0.55 + 0.45 * gsRatio})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, -halfArc, halfArc);
      ctx.stroke();

      ctx.strokeStyle = `rgba(253, 224, 71, ${0.55 * gsRatio})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r + 11, -halfArc * 0.85, halfArc * 0.85);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // Compact crouch low-cover pixel brackets
    if (isCrouch) {
      const b = r + 5;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        rect(ctx, sx * b - (sx > 0 ? 6 : 0), sy * b - (sy > 0 ? 2 : 0), 6, 2, '#fde047');
        rect(ctx, sx * b - (sx > 0 ? 2 : 0), sy * b - (sy > 0 ? 6 : 0), 2, 6, '#fde047');
      }
    }

    // Wraith active void ring
    if (isPhasing) {
      ctx.strokeStyle = '#d8b4fe';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, r + 7, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore(); // end tank translate

    // 7. Circular Action Progress Arc (Heal / Reload / Swap / Tactical Windup)
    drawTankProgressArc(tank, state, r);

    // Shield, health and team marker
    drawTankOverheadHud(tank, state, r, sm, showVitals);
  }

  function drawTankProgressArc(tank, state, r) {
    let progress = null;
    let color = '#57ccff';
    let label = '';

    if (tank.heal && tank.heal.kind) {
      const total = tank.heal.totalTicks || tank.heal.maxTicks || 60;
      const left = tank.heal.ticksLeft ?? 0;
      progress = clamp(1 - left / Math.max(1, total), 0, 1);
      color = tank.heal.kind === 'medkit' ? '#4ade80' : '#57ccff';
      label = tank.heal.kind === 'battery' ? 'BAT' : tank.heal.kind === 'medkit' ? 'MED' : 'CELL';
    } else if (tank.ampChannel && (typeof tank.ampChannel === 'number' ? tank.ampChannel > 0 : (tank.ampChannel.ticksLeft ?? 0) > 0)) {
      const w = getWeapon(getWeaponId(tank));
      const isObj = typeof tank.ampChannel === 'object';
      const total = (isObj ? (tank.ampChannel.totalTicks || tank.ampChannel.maxTicks) : null) || w.ampChargeTicks || 50;
      const left = isObj ? (tank.ampChannel.ticksLeft ?? 0) : tank.ampChannel;
      progress = clamp(1 - left / Math.max(1, total), 0, 1);
      color = '#38e8ff';
      label = 'AMP';
    } else if ((tank.reloadTicks ?? 0) > 0) {
      const w = getWeapon(getWeaponId(tank));
      const total = tank.reloadTotalTicks || w.reloadTicks || 34;
      progress = clamp(1 - tank.reloadTicks / Math.max(1, total), 0, 1);
      color = '#fde047';
      label = 'RLD';
    } else if ((tank.swapTicks ?? 0) > 0) {
      const total = tank.swapTotalTicks || 8;
      progress = clamp(1 - tank.swapTicks / Math.max(1, total), 0, 1);
      color = '#cbd5e1';
      label = 'SWP';
    } else if (tank.tactical?.phase === 'windup') {
      const total = tank.tactical.totalTicks || 6;
      progress = clamp(1 - (tank.tactical.ticksLeft ?? 0) / Math.max(1, total), 0, 1);
      color = getHero(tank).color ?? '#d8b4fe';
      label = 'Q';
    }

    if (progress === null) return;

    ctx.save();
    const arcR = r + 12;
    ctx.strokeStyle = 'rgba(17, 25, 33, 0.85)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, arcR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, arcR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    ctx.stroke();

    if (label) {
      ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.strokeText(label, tank.x, tank.y + r + 22);
      ctx.fillStyle = color;
      ctx.fillText(label, tank.x, tank.y + r + 22);
    }
    ctx.restore();
  }

  function drawApexVitalsBar(cx, bottomY, shield, maxShield, hp, maxHp, cellSize, isCompact = false) {
    const width = isCompact ? 58 : 60;
    const left = Math.round(cx - width / 2);
    const top = Math.round(bottomY) - 15;
    const cells = Math.max(1, Math.ceil(maxShield / cellSize));
    const cellW = (width - (cells - 1) * 3) / cells;
    for (let i = 0; i < cells; ++i) {
      const x = left + i * (cellW + 3);
      const ratio = clamp((shield - i * cellSize) / cellSize, 0, 1);
      rect(ctx, x, top, cellW, 6, '#162531');
      rect(ctx, x, top, cellW * ratio, 6, maxShield <= 50 ? '#d6e5ee' : '#4ad4ff');
    }
    const life = clamp(hp / maxHp, 0, 1);
    rect(ctx, left, top + 9, width, 6, '#1b222a');
    rect(ctx, left, top + 9, width * life, 6, life <= 0.35 ? '#ff5750' : '#ffffff');
    return top;
  }


  function drawTargets(state, teamFovPolys, isFogView, viewTeam, onlyScannedHidden = false) {
    const targets = state.targets;
    if (!targets || targets.length === 0) return;

    const cellSize = getTankShieldCell(state);

    for (const tg of targets) {
      const r = tg.radius ?? 20;
      const inFov = !isFogView || isCircleVisibleToPolys(tg.x, tg.y, r, teamFovPolys);
      const scanned = isScannedForTeam(tg, viewTeam);
      if (onlyScannedHidden) {
        if (inFov || !scanned) continue;
      } else if (!inFov) {
        continue;
      }

      const tx = Math.round(tg.x);
      const ty = Math.round(tg.y);
      const alive = tg.alive !== false;
      const hitFlash = (tg.hitFlashTicks ?? 0) > 0;

      if (scanned) {
        const p = 0.5 + 0.5 * Math.sin(elapsed * 10);
        const b = Math.round(r + 10);
        ctx.save();
        ctx.globalAlpha = 0.78 + p * 0.22;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const cx = tx + sx * b;
          const cy = ty + sy * b;
          rect(ctx, cx - (sx > 0 ? 10 : 0), cy - (sy > 0 ? 3 : 0), 10, 3, '#f6553d');
          rect(ctx, cx - (sx > 0 ? 3 : 0), cy - (sy > 0 ? 10 : 0), 3, 10, '#f6553d');
        }
        ctx.restore();
      }

      // Steel rail carriage under moving targets
      if (tg.patrol) {
        rect(ctx, tx - 14, ty - 14, 28, 28, INK);
        rect(ctx, tx - 12, ty - 12, 24, 24, '#33495a');
        rect(ctx, tx - 10, ty - 10, 20, 4, '#8fb0c4');
        rect(ctx, tx - 12, ty - 4, 4, 8, '#ffbd42');
        rect(ctx, tx + 8, ty - 4, 4, 8, '#ffbd42');
      }

      if (!alive) {
        // Knocked-down pixel dummy silhouette + respawn progress ring
        rect(ctx, tx - 16, ty - 6, 32, 16, '#101d2888');
        rect(ctx, tx - 14, ty - 10, 28, 16, INK);
        rect(ctx, tx - 12, ty - 8, 24, 12, '#2d4154');
        rect(ctx, tx - 10, ty - 6, 20, 4, '#4c6477');
        rect(ctx, tx - 4, ty - 2, 8, 4, '#762339');

        const maxResp = tg.respawnMaxTicks ?? tg.maxRespawnTicks ?? 50;
        const left = tg.respawnTicks ?? 0;
        const prog = clamp(1 - left / Math.max(1, maxResp), 0, 1);
        ctx.save();
        ctx.strokeStyle = 'rgba(17, 25, 33, 0.85)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(tx, ty, r + 6, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(tx, ty, r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.stroke();
        ctx.restore();
      } else {
        const hasShield = (tg.shield ?? 0) > 0;
        const maxSh = tg.maxShield ?? state.rules?.vitals?.maxShield ?? 75;
        const isWhite = maxSh <= 50;
        const outlineCol = hitFlash ? '#ffffff' : INK;

        // Ground shadow
        rect(ctx, tx - 16, ty - 14, 36, 36, '#101d2877');

        // Upright S2 pixel-art Armored Firing-Range Dummy
        // Outer shoulder/torso silhouette
        rect(ctx, tx - 16, ty - 18, 32, 36, outlineCol);
        rect(ctx, tx - 20, ty - 12, 40, 24, outlineCol);

        // Armored shoulder plates (blue armor sheen while shield intact; exposed red-steel when cracked)
        rect(ctx, tx - 18, ty - 10, 36, 20, hasShield ? (isWhite ? '#64798e' : '#2a5a8c') : '#4a3038');
        rect(ctx, tx - 14, ty - 16, 28, 32, hasShield ? '#496073' : '#3a222a');
        rect(ctx, tx - 16, ty - 10, 32, 4, hasShield ? (isWhite ? '#edf3ff' : '#57ccff') : '#ff8662');

        // Bullseye chest core
        rect(ctx, tx - 10, ty - 10, 20, 20, INK);
        rect(ctx, tx - 8, ty - 8, 16, 16, '#ba3635');
        rect(ctx, tx - 6, ty - 6, 12, 12, '#f6553d');
        rect(ctx, tx - 2, ty - 2, 4, 4, '#ffdec1');

        // Armored chest trim brackets
        if (hasShield) {
          const trimTop = isWhite ? '#ffffff' : '#c2f5ff';
          const trimBot = isWhite ? '#cbd5e1' : '#57ccff';
          rect(ctx, tx - 14, ty - 14, 6, 3, trimTop);
          rect(ctx, tx + 8, ty - 14, 6, 3, trimTop);
          rect(ctx, tx - 14, ty + 11, 6, 3, trimBot);
          rect(ctx, tx + 8, ty + 11, 6, 3, trimBot);
        }

        // Target shield and health
        const maxHp = tg.maxHp ?? 100;
        drawApexVitalsBar(tx, ty - r - 10, tg.shield ?? 0, maxSh, tg.hp ?? 0, maxHp, cellSize, false);
      }

      // Distance / target badge pill below target
      const tag = tg.distLabel || tg.label;
      if (tag) {
        ctx.save();
        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = Math.ceil(ctx.measureText(tag).width);
        const pillW = tw + 12;
        const pillH = 16;
        const px = Math.round(tx - pillW * 0.5);
        const py = ty + r + 8;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(px, py, pillW, pillH, 4);
        } else {
          ctx.rect(px, py, pillW, pillH);
        }
        ctx.fillStyle = 'rgba(17, 25, 33, 0.86)';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = alive ? (tg.patrol ? '#fde047' : '#94a3b8') : '#475569';
        ctx.stroke();
        ctx.fillStyle = alive ? '#edf3ff' : '#94a3b8';
        ctx.fillText(tag, tx, py + pillH * 0.5 + 0.5);
        ctx.restore();
      }
    }
  }

  function drawTankOverheadHud(tank, state, r, sm, showVitals) {
    const isSquad = (state.tanks?.length ?? 0) > 2;

    // Keep the two bars legible as the larger arena scales down to fit the canvas.
    const size = isSquad ? clamp(.35 / view.scale, 1, 1.45) : 1;
    const cx = Math.round(clamp(tank.x, 30 * size, state.map.width - 30 * size));
    const above = tank.y - r - 10;
    const below = above < 35 * size;
    // At the top edge, leave the action label clear and point back up at the tank.
    const bottom = below ? tank.y + r + 35 + 15 * size : above;
    ctx.save();
    ctx.translate(cx, Math.round(bottom));
    ctx.scale(size, size);
    let top = 0;
    if (showVitals) {
      const maxShield = getTankMaxShield(tank, state);
      const cellSize = getTankShieldCell(state);
      const maxHp = getTankMaxHp(tank, state);
      const shield = clamp(tank.shield ?? 0, 0, maxShield);
      const hp = clamp(tank.hp ?? 0, 0, maxHp);
      top = drawApexVitalsBar(0, 0, shield, maxShield, hp, maxHp, cellSize, isSquad);
    }

    const baseY = below ? top + 33 : top - 18;
    ctx.fillStyle = sm.factionBase;
    ctx.beginPath();
    ctx.moveTo(-11, baseY);
    ctx.lineTo(11, baseY);
    ctx.lineTo(0, baseY + (below ? -14 : 14));
    ctx.fill();
    ctx.restore();
  }


  function drawBullets(state, teamFovPolys, isFogView, viewTeam) {
    const bullets = state.bullets;
    if (!bullets || bullets.length === 0) return;

    for (const b of bullets) {
      const bTeam = getTeam(b);
      if (isFogView && bTeam !== viewTeam && !isPointVisibleToPolys(b.x, b.y, teamFovPolys)) {
        continue;
      }
      const wId = b.weaponId ?? b.weapon;
      const w = getWeapon(wId);
      const sm = SIDE_META[bTeam] ?? SIDE_META[0];
      const isSentinel = wId === 'sentinel' || wId === 'sniper';
      const isAmpedSentinel = isSentinel && !!b.amped;
      const baseCol = isAmpedSentinel
        ? (w.ampedColor ?? '#38e8ff')
        : b.amped
          ? '#fde047'
          : (b.color ?? w.color ?? sm.pal[2]);
      const spd = Math.hypot(b.vx || 0, b.vy || 0) || 1;
      const ux = b.vx / spd;
      const uy = b.vy / spd;
      const tailSteps = isAmpedSentinel ? 8 : isSentinel ? 6 : (wId === 'peacekeeper' || wId === 'shotgun') ? 2 : wId === 'devotion' ? 4 : 3;
      const stepDist = isSentinel ? 10 : 7;

      // Electrified rail beam trail for amped Sentinel shots
      if (isAmpedSentinel) {
        const beamLen = w.tracerLen ?? 56;
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 232, 255, 0.45)';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(b.x - ux * beamLen, b.y - uy * beamLen);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.strokeStyle = '#38e8ff';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(b.x - ux * beamLen, b.y - uy * beamLen);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(b.x - ux * (beamLen * 0.72), b.y - uy * (beamLen * 0.72));
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }

      // Stepped S2 pixel tracer trail
      for (let i = tailSteps; i >= 1; i--) {
        const tx = Math.round(b.x - ux * stepDist * i);
        const ty = Math.round(b.y - uy * stepDist * i);
        const sz = i === tailSteps ? 4 : 6;
        ctx.save();
        ctx.globalAlpha = 0.78 - (i / (tailSteps + 1)) * 0.55;
        rect(ctx, tx - Math.floor(sz / 2), ty - Math.floor(sz / 2), sz, sz, baseCol);
        ctx.restore();
      }

      // Iconic S2 pixel bullet head (ink border + base body + #fffbe1 hot core)
      const bx = Math.round(b.x);
      const by = Math.round(b.y);
      const big = isSentinel || b.amped;
      const out = isAmpedSentinel ? 14 : big ? 12 : 10;
      const mid = isAmpedSentinel ? 10 : big ? 8 : 6;
      const core = isAmpedSentinel ? 6 : 4;
      rect(ctx, bx - out / 2, by - out / 2, out, out, INK);
      rect(ctx, bx - mid / 2, by - mid / 2, mid, mid, baseCol);
      rect(ctx, bx - core / 2, by - core / 2, core, core, isAmpedSentinel ? '#ffffff' : '#fffbe1');
    }
  }

  function drawVfx() {
    // Expanding sonar cones (Bloodhound)
    for (const s of scans) {
      const t = s.age / s.life;
      const curR = s.maxRange * (1 - Math.pow(1 - t, 2.2));
      const halfCone = (s.coneDeg * Math.PI / 180) * 0.5;
      const alpha = (1 - t) * 0.88;

      ctx.save();
      ctx.globalAlpha = alpha;
      const grad = ctx.createRadialGradient(s.x, s.y, Math.max(1, curR - 72), s.x, s.y, curR);
      grad.addColorStop(0, 'rgba(246, 85, 61, 0)');
      grad.addColorStop(0.7, 'rgba(246, 85, 61, 0.18)');
      grad.addColorStop(1, 'rgba(255, 134, 98, 0.48)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.arc(s.x, s.y, curR, s.angle - halfCone, s.angle + halfCone);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#ff8662';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, curR, s.angle - halfCone, s.angle + halfCone);
      ctx.stroke();
      ctx.restore();
    }

    // Crisp pixel muzzle flashes
    for (const f of flashes) {
      const alpha = 1 - f.age / f.life;
      const sz = Math.round(f.size * (0.7 + 0.5 * alpha));
      ctx.save();
      ctx.translate(Math.round(f.x), Math.round(f.y));
      ctx.rotate(f.angle);
      ctx.globalAlpha = alpha;
      rect(ctx, 0, -Math.round(sz * 0.35), sz, Math.round(sz * 0.7), f.color);
      rect(ctx, 2, -Math.round(sz * 0.2), Math.round(sz * 0.65), Math.round(sz * 0.4), '#fffbe1');
      ctx.restore();
    }

    // Expanding rings (crack / heal / dash / kill / smoke)
    for (const rg of rings) {
      const t = rg.age / rg.life;
      const curR = rg.r0 + (rg.r1 - rg.r0) * (1 - Math.pow(1 - t, 2));
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.width * (1 - t * 0.45);
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, curR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Shield-crack pixel glass shards
    for (const sh of shards) {
      const k = sh.age / sh.life;
      const d = Math.round((1 - k * 0.75) * sh.size);
      if (d <= 0) continue;
      const sx = Math.round(sh.x - d / 2);
      const sy = Math.round(sh.y - d / 2);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      rect(ctx, sx - 1, sy - 1, d + 2, d + 2, INK);
      rect(ctx, sx, sy, d, d, sh.color);
      ctx.restore();
    }

    // S2-style shrinking pixel-square particles
    for (const p of particles) {
      const k = p.age / p.life;
      const d = Math.round((1 - k) * p.size);
      if (d <= 0) continue;
      let col = p.color;
      if (p.palette === 'fire') {
        col = k < 0.25 ? '#fff8b4' : k < 0.5 ? '#ffc13c' : k < 0.73 ? '#f15d23' : '#473d35';
      } else if (p.palette === 'whiteShield') {
        col = k < 0.35 ? '#ffffff' : k < 0.7 ? '#edf3ff' : '#94a3b8';
      } else if (p.palette === 'shield') {
        col = k < 0.3 ? '#c2f5ff' : k < 0.65 ? '#57ccff' : '#205ab7';
      } else if (p.palette === 'gold') {
        col = k < 0.35 ? '#fef9c3' : k < 0.7 ? '#fde047' : '#a16207';
      }
      rect(ctx, Math.round(p.x - d / 2), Math.round(p.y - d / 2), d, d, col);
    }

    // Reserve the impact point for the newest hit. Older hits recede in place.
    const labels = [];
    for (let i = floatTexts.length - 1; i >= 0; --i) {
      const ft = floatTexts[i];
      const alpha = clamp(1 - Math.pow(ft.age / ft.life, 2), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      let { text, x, y, color, size } = ft;
      if (ft.damage) {
        const s = view.scale;
        ctx.scale(1 / s, 1 / s);
        const unit = clamp(view.cssW / 900, 0.72, 1);
        const heavy = ft.damage >= 45;
        const height = (heavy ? 22 : 17) * unit * (1 - ft.row * 0.09);
        const kick = (heavy ? 0.22 : 0.13) * Math.max(0, 1 - ft.age / 0.16) ** 2;
        const zoom = height * (1 + kick) / 20;
        const rise = (11 * (1 - (1 - ft.age / ft.life) ** 3) + 24 * ft.row) * unit;
        const below = y < view.mapH / 2 && y * s < 68 * s + 88 * unit;
        const gap = Math.max((below ? 110 : 68) * s, 21 * unit);
        size = zoom * 20 + 3;
        y = Math.round(clamp(y * s + (below ? 1 : -1) * (gap + rise + height / 2 + 3), size / 2, view.mapH * s - size / 2));
        const half = Math.ceil((ft.width + 3.2) * zoom / 2 + 2);
        const right = view.mapW * s - half;
        const anchor = Math.round(x * s);
        x = clamp(anchor + (ft.shift ?? 0), half, right);
        const row = labels.filter(p => Math.abs(p.y - y) < (p.size + size) / 2);
        const free = at => at >= half && at <= right && row.every(p => Math.abs(p.x - at) >= p.half + half);
        if (!free(x)) {
          const sides = row.flatMap(p => [p.x - p.half - half, p.x + p.half + half]);
          x = sides.filter(free).sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0] ?? x;
          ft.shift = x - anchor;
        }
        labels.push({ x, y, size, half });

        ctx.globalAlpha = (1 - (ft.age / ft.life) ** 4) * (1 - 0.28 * ft.row);
        ctx.translate(x, y);
        ctx.transform(zoom, 0, -0.16 * zoom, zoom, 0, 0);
        ctx.translate(-ft.width / 2, -10);
        const ink = ctx.createLinearGradient(0, 0, 0, 20);
        ink.addColorStop(0, '#ffad92');
        ink.addColorStop(0.15, '#ff6758');
        ink.addColorStop(0.62, '#ff4248');
        ink.addColorStop(1, '#f42a45');
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#371424';
        ctx.shadowColor = '#140c1bb0';
        ctx.shadowOffsetY = 1.2 * view.dpr;
        ctx.shadowBlur = 1.4 * view.dpr;
        ctx.stroke(ft.path);
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = ink;
        ctx.fill(ft.path, 'evenodd');
        ctx.restore();
        continue;
      }
      ctx.font = `800 ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
    }
  }

  function drawTeamFogShroud(mapW, mapH, teamFovPolys, viewTeam) {
    if (!teamFovPolys || teamFovPolys.length === 0) return;
    const edgeColor = viewTeam === 1 ? 'rgba(255, 134, 98, 0.30)' : 'rgba(87, 204, 255, 0.30)';

    if (teamFovPolys.length === 1 || typeof document === 'undefined') {
      const poly = teamFovPolys[0];
      if (!poly || poly.length < 3) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, mapW, mapH);
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i].x, poly[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(10, 15, 24, 0.78)';
      ctx.fill('evenodd');

      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i].x, poly[i].y);
      }
      ctx.closePath();
      ctx.strokeStyle = edgeColor;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Union cutout for multi-tank 3v3 squad vision via half-res offscreen mask (zero overlap inversion!)
    const fw = Math.max(1, Math.ceil(mapW / 2));
    const fh = Math.max(1, Math.ceil(mapH / 2));
    if (!fogCanvas) fogCanvas = document.createElement('canvas');
    if (fogCanvas.width !== fw || fogCanvas.height !== fh) {
      fogCanvas.width = fw;
      fogCanvas.height = fh;
    }
    const fc = fogCanvas.getContext('2d');
    fc.setTransform(1, 0, 0, 1, 0, 0);
    fc.clearRect(0, 0, fw, fh);
    fc.globalCompositeOperation = 'source-over';
    fc.fillStyle = 'rgba(10, 15, 24, 0.78)';
    fc.fillRect(0, 0, fw, fh);

    fc.globalCompositeOperation = 'destination-out';
    fc.fillStyle = '#000000';
    for (const poly of teamFovPolys) {
      if (!poly || poly.length < 3) continue;
      fc.beginPath();
      fc.moveTo(poly[0].x * 0.5, poly[0].y * 0.5);
      for (let i = 1; i < poly.length; i++) {
        fc.lineTo(poly[i].x * 0.5, poly[i].y * 0.5);
      }
      fc.closePath();
      fc.fill();
    }
    fc.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.drawImage(fogCanvas, 0, 0, mapW, mapH);
    ctx.strokeStyle = edgeColor;
    ctx.lineWidth = 1.4;
    for (const poly of teamFovPolys) {
      if (!poly || poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i].x, poly[i].y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRing(state, mapW, mapH) {
    if (!state.flags?.ring || !state.ring) return;
    const ring = state.ring;
    const rx = ring.x ?? mapW * 0.5;
    const ry = ring.y ?? mapH * 0.5;
    const rad = Math.max(0, ring.radius ?? 0);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mapW, mapH);
    if (rad > 0) {
      ctx.moveTo(rx + rad, ry);
      ctx.arc(rx, ry, rad, 0, Math.PI * 2, true);
    }
    ctx.fillStyle = 'rgba(246, 85, 61, 0.22)';
    ctx.fill('evenodd');

    if (rad > 0) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#f6553d';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (ring.nextRadius != null && ring.nextRadius > 1) {
      const nx = ring.nextX ?? rx;
      const ny = ring.nextY ?? ry;
      ctx.strokeStyle = 'rgba(255, 251, 225, 0.68)';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(nx, ny, ring.nextRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawCrosshair(tank, mouseWorld, pointerLocked = false) {
    if (!tank?.alive || !mouseWorld) return;

    const wId = getWeaponId(tank);
    const w = getWeapon(wId);
    const rawDist = Math.hypot(mouseWorld.x - tank.x, mouseWorld.y - tank.y);
    const aimDist = clamp(rawDist, 48, w.range ?? 980);
    const recoilRad = ((tank.recoilOffsetDeg ?? 0) * Math.PI) / 180;
    const realAngle = (tank.angle ?? 0) + recoilRad;

    // Actual turret aim reticle position along tank.angle + recoilOffsetDeg
    const rx = tank.x + Math.cos(realAngle) * aimDist;
    const ry = tank.y + Math.sin(realAngle) * aimDist;

    // Dynamic spread gap matching simulation's dual hipfire/ADS quadratic spread blend
    const adsP = clamp(tank.adsProgress ?? 0, 0, 1);
    const spreadBlend = adsP * adsP;
    let halfSpreadDeg;
    if (wId === 'peacekeeper') {
      const choke = clamp(tank.choke ?? 0, 0, 1);
      const wide = w.spreadHalfDeg ?? 11.5;
      const tight = w.chokeMinHalfDeg ?? 2.2;
      halfSpreadDeg = wide + (tight - wide) * choke;
    } else {
      const hipBase = w.hipBaseSpreadDeg ?? w.baseSpreadDeg ?? w.spreadDeg ?? 1.2;
      const adsBase = w.adsBaseSpreadDeg ?? w.baseSpreadDeg ?? w.spreadDeg ?? 0.3;
      const hipMax = w.hipMaxBloomDeg ?? w.maxBloomDeg ?? 4.0;
      const adsMax = w.adsMaxBloomDeg ?? w.maxBloomDeg ?? 1.5;
      const curBase = hipBase + (adsBase - hipBase) * spreadBlend;
      const curMax = hipMax + (adsMax - hipMax) * spreadBlend;
      halfSpreadDeg = curBase + Math.min(tank.bloomDeg ?? 0, curMax);
    }
    const spreadRad = (halfSpreadDeg * Math.PI) / 180;
    const spreadGap = clamp(4 + Math.tan(spreadRad) * aimDist * 0.65, 5, 58);
    const tickLen = adsP >= 0.5 ? 7 : 9;
    const invS = 1 / Math.max(0.25, view.scale);

    const isSentinelAmped = wId === 'sentinel' && (tank.sentinelAmpTicks ?? 0) > 0;
    const isPkChoking = wId === 'peacekeeper' && (tank.choke ?? 0) > 0.12;
    const isAds = adsP >= 0.5;
    const accentCol = isSentinelAmped ? '#38e8ff' : isPkChoking ? '#38e8ff' : (w.color ?? '#57ccff');

    ctx.save();
    // 1. Aim target guide dot at mouseWorld (when Pointer Locked, DOM #virtualCursor renders above both canvas & left rack)
    const mx = mouseWorld.x;
    const my = mouseWorld.y;
    if (!pointerLocked) {
      ctx.strokeStyle = isAds ? 'rgba(255, 255, 255, 0.50)' : 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 1.2 * invS;
      ctx.beginPath();
      ctx.arc(mx, my, (isAds ? 3.5 : 4.5) * invS, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(mx, my, 1.4 * invS, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Actual turret aim line from tank muzzle along realAngle (crisper when ADSing)
    const muzzleDist = (tank.radius ?? 19) + 12;
    ctx.strokeStyle = isSentinelAmped
      ? 'rgba(56, 232, 255, 0.36)'
      : isAds
        ? 'rgba(255, 240, 175, 0.32)'
        : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = (isAds ? 1.5 : 1.2) * invS;
    ctx.setLineDash(isAds ? [10 * invS, 5 * invS] : [6 * invS, 6 * invS]);
    ctx.beginPath();
    ctx.moveTo(tank.x + Math.cos(tank.angle ?? 0) * muzzleDist, tank.y + Math.sin(tank.angle ?? 0) * muzzleDist);
    ctx.lineTo(rx, ry);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. Dynamic reticle at (rx, ry) reflecting live hipfire/ADS spread, recoil sway & bloom
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.4 * invS;
    ctx.beginPath();
    ctx.moveTo(rx - spreadGap - tickLen, ry); ctx.lineTo(rx - spreadGap, ry);
    ctx.moveTo(rx + spreadGap, ry); ctx.lineTo(rx + spreadGap + tickLen, ry);
    ctx.moveTo(rx, ry - spreadGap - tickLen); ctx.lineTo(rx, ry - spreadGap);
    ctx.moveTo(rx, ry + spreadGap); ctx.lineTo(rx, ry + spreadGap + tickLen);
    ctx.stroke();

    ctx.strokeStyle = (isSentinelAmped || (isPkChoking && (tank.choke ?? 0) > 0.85))
      ? '#c2f5ff'
      : isAds ? '#ffefad' : '#ffffff';
    ctx.lineWidth = 1.7 * invS;
    ctx.stroke();

    // Subtle ADS sight ring around tight reticle when zoomed in
    if (adsP > 0.25) {
      ctx.save();
      ctx.globalAlpha = (adsP - 0.25) * 0.72;
      ctx.strokeStyle = accentCol;
      ctx.lineWidth = 1.3 * invS;
      ctx.beginPath();
      ctx.arc(rx, ry, spreadGap + 3 * invS, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Crisp pixel center dot
    const dot = Math.max(2, 2.2 * invS);
    rect(ctx, rx - dot, ry - dot, dot * 2, dot * 2, accentCol);

    // 3b. Snappy Apex-style diagonal X hitmarker flash on confirmed hit / crack / kill
    if (hitMarker.age < hitMarker.life) {
      const k = 1 - hitMarker.age / hitMarker.life;
      const hmIn = (hitMarker.heavy ? 5.5 : 4.2) * invS;
      const hmOut = ((hitMarker.heavy ? 14.5 : 10.5) + (1 - k) * 3) * invS;
      ctx.save();
      ctx.globalAlpha = clamp(k * 1.25, 0, 1);
      ctx.strokeStyle = INK;
      ctx.lineWidth = (hitMarker.heavy ? 4.2 : 3.2) * invS;
      ctx.beginPath();
      ctx.moveTo(rx - hmOut, ry - hmOut); ctx.lineTo(rx - hmIn, ry - hmIn);
      ctx.moveTo(rx + hmIn, ry - hmIn); ctx.lineTo(rx + hmOut, ry - hmOut);
      ctx.moveTo(rx - hmOut, ry + hmOut); ctx.lineTo(rx - hmIn, ry + hmIn);
      ctx.moveTo(rx + hmIn, ry + hmIn); ctx.lineTo(rx + hmOut, ry + hmOut);
      ctx.stroke();

      ctx.strokeStyle = hitMarker.color;
      ctx.lineWidth = (hitMarker.heavy ? 2.2 : 1.7) * invS;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Reload / Heal / Sentinel Amp Channel ring around active reticle
    let progress = null;
    let ringColor = '#fde047';
    if (tank.heal && tank.heal.kind) {
      const total = tank.heal.totalTicks || tank.heal.maxTicks || 60;
      progress = clamp(1 - (tank.heal.ticksLeft ?? 0) / Math.max(1, total), 0, 1);
      const isWhiteArmor = (tank.maxShield ?? 75) <= 50;
      ringColor = tank.heal.kind === 'medkit' ? '#4ade80' : (isWhiteArmor ? '#edf3ff' : '#57ccff');
    } else if (tank.ampChannel && (typeof tank.ampChannel === 'number' ? tank.ampChannel > 0 : (tank.ampChannel.ticksLeft ?? 0) > 0)) {
      const isObj = typeof tank.ampChannel === 'object';
      const total = (isObj ? (tank.ampChannel.totalTicks || tank.ampChannel.maxTicks) : null) || w.ampChargeTicks || 50;
      const left = isObj ? (tank.ampChannel.ticksLeft ?? 0) : tank.ampChannel;
      progress = clamp(1 - left / Math.max(1, total), 0, 1);
      ringColor = '#38e8ff';
    } else if ((tank.reloadTicks ?? 0) > 0) {
      const total = tank.reloadTotalTicks || w.reloadTicks || 34;
      progress = clamp(1 - tank.reloadTicks / Math.max(1, total), 0, 1);
      ringColor = '#fde047';
    }

    if (progress !== null) {
      const cr = spreadGap + 8;
      ctx.strokeStyle = 'rgba(17, 25, 33, 0.8)';
      ctx.lineWidth = 3.2 * invS;
      ctx.beginPath();
      ctx.arc(rx, ry, cr, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 2.2 * invS;
      ctx.beginPath();
      ctx.arc(rx, ry, cr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();
    }
    ctx.restore();
  }

  function collectFov(state, viewMode, viewTeam, showFov) {
    const walls = state.visionWalls;
    const smokeFields = getSmokeFields(state);
    const { fovDeg, maxRange } = getFovParams(state);
    const bounds = state.map;

    // Precompute clipped FOV polygons when needed (infinite range clipped cleanly by walls, smoke & arena bounds)
    const fovPolys = [];
    const teamFovPolys = [];
    if (state.flags?.fogOfWar && state.tanks) {
      for (let i = 0; i < state.tanks.length; i++) {
        const t = state.tanks[i];
        const isFriendly = getTeam(t) === viewTeam;
        const needPoly = (viewMode === 'god' && showFov) || (viewMode === 'p0' && isFriendly);
        if (needPoly && t?.alive) {
          const raw = computeFovPolygon(t.x, t.y, t.angle ?? 0, fovDeg, maxRange, walls, smokeFields, 120, bounds);
          const poly = ensureClosedFovPoly(t.x, t.y, raw);
          fovPolys[i] = poly;
          if (isFriendly) teamFovPolys.push(poly);
        } else {
          fovPolys[i] = null;
        }
      }
    }

    return { fovPolys, teamFovPolys };
  }

  function render(state, opts = {}) {
    if (!state || !state.map) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = lastFrameMs ? clamp((now - lastFrameMs) * 0.001, 0, 0.05) : 0.016;
    lastFrameMs = now;
    elapsed += dt;

    const mapW = state.map.width || 2400;
    const mapH = state.map.height || 1440;
    if (!syncViewport(mapW, mapH, opts.leftInset || 0)) return;

    const viewMode = opts.viewMode ?? 'god';
    const showFov = opts.showFov !== false;
    const fogActive = !!state.flags?.fogOfWar;
    const isFogView = viewMode === 'p0' && fogActive;

    // Optional single-player controlled tank (supports Range idx 0 or ANY tank 0..5 in 3v3!)
    const humanIdx = opts.humanIndex !== undefined ? opts.humanIndex : (opts.isHumanP0 ? 0 : null);
    const humanTank = (humanIdx != null && state.tanks?.[humanIdx]) ? state.tanks[humanIdx] : null;
    const viewTeam = humanTank ? getTeam(humanTank) : 0;
    const showAllVitals = state.isRange || (humanIdx === null && viewMode === 'god');

    const { fovPolys, teamFovPolys } = collectFov(state, viewMode, viewTeam, showFov);
    ingestEvents(state, teamFovPolys, isFogView, viewTeam, false, humanIdx);
    updateVfx(dt);

    // Prepare S2 half-res offscreen pixel terrain (1x per map)
    const ground = ensureTerrain(state.map);

    ctx.save();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0b111b';
    ctx.fillRect(0, 0, view.cssW, view.cssH);

    // Enter arena world space
    ctx.translate(view.offsetX, view.offsetY);
    ctx.scale(view.scale, view.scale);
    ctx.imageSmoothingEnabled = false;

    // Layer 1 + 3 + 4: Pre-rendered S2 2px pixel-art terrain (dock frame + deck tiles + markings + low covers + high walls)
    if (ground) {
      // Smooth downscale on small screens to eliminate nearest-neighbor moire/shimmer
      ctx.imageSmoothingEnabled = !!state.map.floors || (view.scale * view.dpr < 0.85);
      ctx.drawImage(ground, -PAD, -PAD, ground.width * 2, ground.height * 2);
      ctx.imageSmoothingEnabled = false;
    } else {
      rect(ctx, -PAD, -PAD, mapW + PAD * 2, mapH + PAD * 2, '#111f32');
      rect(ctx, 0, 0, mapW, mapH, '#3b5164');
    }

    // Clip dynamic battlefield layers inside arena bounds
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mapW, mapH);
    ctx.clip();

    if (state.map.barriers) {
      // Closed doors stop sight at the near edge, before their center.
      const barriers = isFogView && !state.isRange ? state.map.barriers.filter(b =>
        isPointVisibleToPolys(b.x + b.w / 2, b.y + b.h / 2, teamFovPolys) ||
        teamFovPolys.some(poly => poly.some((p, i) => {
          const next = poly[(i + 1) % poly.length];
          return segmentRectHit(p.x, p.y, next.x, next.y, b);
        }))
      ) : state.map.barriers;
      drawBarriers(barriers, dt);
    }

    // Footprints (Bloodhound)
    drawFootprints(state, viewMode, viewTeam);

    // Layer 2a: God-view FOV cones
    if (viewMode === 'god' && showFov && fogActive) {
      drawGodFovCones(state, fovPolys);
    }

    // Floor sound pulse rings
    drawSounds(state, viewMode, viewTeam);

    // Eliminated tank death-boxes / charred marks on deck (underneath live action)
    if (state.tanks && !state.isRange) {
      for (const t of state.tanks) {
        if (t && !t.alive) {
          drawEliminatedTank(t);
        }
      }
    }

    // Slide pixel trails
    drawSlideTrails();

    // Layer 5: Gadgets & Fields (ampwall, snare, smokeCanister, dome, smoke)
    drawGadgetsAndFields(state, teamFovPolys, isFogView, viewTeam);

    // Firing-Range Armored Target Dummies (state.targets)
    drawTargets(state, teamFovPolys, isFogView, viewTeam, false);

    // Layer 6: S2 Pixel-Art Tanks (with combined friendly squad fog filtering)
    const scannedHiddenTanks = [];
    if (state.tanks) {
      for (let i = 0; i < state.tanks.length; i++) {
        const t = state.tanks[i];
        if (!t?.alive) continue;
        const isControlled = humanIdx != null && i === humanIdx;
        if (isFogView && getTeam(t) !== viewTeam) {
          const inFov = isCircleVisibleToPolys(t.x, t.y, getTankRadius(t, state), teamFovPolys);
          if (inFov) {
            drawTank(t, state, false, false, false, viewTeam);
          } else if (isScannedForTeam(t, viewTeam)) {
            scannedHiddenTanks.push(t);
          }
        } else {
          drawTank(t, state, showAllVitals || getTeam(t) === viewTeam, false, isControlled, viewTeam);
        }
      }
    }

    // Layer 7: S2 Pixel Bullets & VFX
    drawBullets(state, teamFovPolys, isFogView, viewTeam);
    drawVfx();

    // Layer 2b: Fog-of-War tactical shroud outside combined friendly team FOV polygons
    if (isFogView && teamFovPolys.length > 0) {
      drawTeamFogShroud(mapW, mapH, teamFovPolys, viewTeam);
      drawTargets(state, teamFovPolys, isFogView, viewTeam, true);
      for (const t of scannedHiddenTanks) {
        drawTank(t, state, false, true, false, viewTeam);
      }
    }

    // Layer 8: Dynamic Ring (omitted in Firing Range)
    if (!state.isRange) {
      drawRing(state, mapW, mapH);
    }

    // Layer 9: Human Aiming Crosshair (for controlled tank in Range or 3v3)
    if (humanTank && humanTank.alive && opts.mouseWorld) {
      drawCrosshair(humanTank, opts.mouseWorld, !!opts.pointerLocked);
    }

    ctx.restore(); // end arena clip
    ctx.restore(); // end viewport transform

    const target = opts.barrierTarget;
    if (humanTank?.alive && target && !state.done) {
      const glass = target.kind === 'glass';
      const label = glass ? opts.meleeKey + '  击碎硬光玻璃' :
        opts.interactKey + (target.open ? '  关门' : '  开门') + '     ' + opts.meleeKey + '  破拆';
      ctx.save();
      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      ctx.font = 'bold 13px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const width = Math.ceil(ctx.measureText(label).width) + 26;
      const x = Math.round((view.cssW - width) / 2);
      const y = opts.pointerLocked ? 40 : 10;
      rect(ctx, x, y, width, 28, '#101b27eb');
      rect(ctx, x, y, 3, 28, glass ? '#76eaff' : '#ffd05b');
      ctx.fillStyle = '#f6f9fb';
      ctx.fillText(label, view.cssW / 2, y + 14);
      ctx.restore();
    }
  }

  return {
    render,
    captureDamage(state, viewMode, humanIndex) {
      const fog = viewMode === 'p0' && state.flags?.fogOfWar;
      ingestEvents(state, null, fog, getTeam(state.tanks[humanIndex]), true, humanIndex);
    },
    screenToWorld,
    worldToScreen,
    resetEffects,
  };
}

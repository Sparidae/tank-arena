// Olympus — Hammond Labs (Reconstructed directly from extracted mp_rr_olympus_mu3 3D BSP & static props)
// Reference: E:\apex-map-extract\hammond_labs (rotated -29.291 deg to Hammond's true architectural symmetry axis)
// Coordinate mapping: Apex symmetry HU (rx, ry) -> S3 world px:
//   x = CX + rx * SCALE,  y = CY - ry * SCALE   (CX = 2080, CY = 1680, SCALE = 0.68 px/HU)
// Dimensions: 4160 x 3360 (104 x 84 navGrid cells @ 40px).

const WIDTH = 4160;
const HEIGHT = 3360;
const CX = 2080;
const CY = 1680;
const SCALE = 0.68;

const hx = (rx) => Math.round((CX + rx * SCALE) * 10) / 10;
const hy = (ry) => Math.round((CY - ry * SCALE) * 10) / 10;
const hs = (hu) => Math.round(hu * SCALE * 10) / 10;

// Rotated rectangle (OBB) spanning exact Apex CAD endpoints (x1, y1) -> (x2, y2)
function segObj(rx1, ry1, rx2, ry2, thick, kind, extra = null) {
  const x1 = hx(rx1), y1 = hy(ry1);
  const x2 = hx(rx2), y2 = hy(ry2);
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const angle = Math.atan2(dy, dx);
  const obj = {
    x: Math.round((mx - len * 0.5) * 10) / 10,
    y: Math.round((my - thick * 0.5) * 10) / 10,
    w: Math.round(len * 10) / 10,
    h: thick,
    kind,
  };
  if (Math.abs(angle) > 1e-4 && Math.abs(Math.abs(angle) - Math.PI) > 1e-4) {
    obj.angle = Math.round(angle * 10000) / 10000;
  }
  if (extra) Object.assign(obj, extra);
  return obj;
}

// Smooth circular arc wall built from overlapping rotated OBB chords (zero raycast micro-leaks)
function arcWalls(cxHu, cyHu, rHu, a0Deg, a1Deg, segs, thick, kind) {
  const out = [];
  const rad = Math.PI / 180;
  for (let i = 0; i < segs; i++) {
    const t0 = (a0Deg + ((a1Deg - a0Deg) * i) / segs) * rad;
    const t1 = (a0Deg + ((a1Deg - a0Deg) * (i + 1)) / segs) * rad;
    const x1 = cxHu + Math.cos(t0) * rHu;
    const y1 = cyHu + Math.sin(t0) * rHu;
    const x2 = cxHu + Math.cos(t1) * rHu;
    const y2 = cyHu + Math.sin(t1) * rHu;
    // Slight 14 HU chord extension on inner joints fuses segments seamlessly
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1;
    const pad0 = i > 0 ? 10 : 0;
    const pad1 = i < segs - 1 ? 10 : 0;
    out.push(segObj(
      x1 - (dx / d) * pad0, y1 - (dy / d) * pad0,
      x2 + (dx / d) * pad1, y2 + (dy / d) * pad1,
      thick, kind
    ));
  }
  return out;
}

// Angled arc barrier chord (breakable panoramic curved glass panel)
function arcBarrier(cxHu, cyHu, rHu, a0Deg, a1Deg, thick, kind, extra = null) {
  const t0 = (a0Deg * Math.PI) / 180;
  const t1 = (a1Deg * Math.PI) / 180;
  return segObj(
    cxHu + Math.cos(t0) * rHu, cyHu + Math.sin(t0) * rHu,
    cxHu + Math.cos(t1) * rHu, cyHu + Math.sin(t1) * rHu,
    thick, kind, extra
  );
}

// True circular obstacle (exact circle collision, LOS & navGrid)
function circleObj(rxHu, ryHu, rHu, kind) {
  const cx = hx(rxHu), cy = hy(ryHu), r = hs(rHu);
  return {
    shape: 'circle',
    cx, cy, r,
    x: Math.round((cx - r) * 10) / 10,
    y: Math.round((cy - r) * 10) / 10,
    w: Math.round(r * 2 * 10) / 10,
    h: Math.round(r * 2 * 10) / 10,
    kind,
  };
}

// Axis-aligned rectangle specified in real Apex symmetry HU bounds (rx0..rx1, ry0..ry1)
function rectHu(rx0, rx1, ry0, ry1, kind) {
  const x0 = hx(Math.min(rx0, rx1));
  const x1 = hx(Math.max(rx0, rx1));
  const y0 = hy(Math.max(ry0, ry1)); // higher ry -> smaller canvas y
  const y1 = hy(Math.min(ry0, ry1));
  return {
    x: x0,
    y: y0,
    w: Math.round((x1 - x0) * 10) / 10,
    h: Math.round((y1 - y0) * 10) / 10,
    kind,
  };
}

// Symmetric mirror helper for left/right architectural pieces across rx = 0
function mirrorSegs(list) {
  const out = [];
  for (const [rx1, ry1, rx2, ry2, thick, kind, extra] of list) {
    out.push(segObj(rx1, ry1, rx2, ry2, thick, kind, extra));
    out.push(segObj(-rx2, ry2, -rx1, ry1, thick, kind, extra));
  }
  return out;
}

// Exact measured circle parameters from mp_rr_olympus_mu3 BSP slice:
//   North Outer Panoramic Glass Arc: center (0, 142), R = 1529 HU
//   North Inner Rotunda Arc Walls:   center (0, 242), R = 1019 HU
const N_OUTER_CY = 142;
const N_OUTER_R = 1529;
const N_INNER_CY = 242;
const N_INNER_R = 1019;

// Structural steel mullion piers along the 150-deg North Glass Curtain Wall
const northMullions = [];
for (const deg of [77.5, 59.5, 41.5, 22.5]) {
  for (const a of [deg, 180 - deg]) {
    const rad = (a * Math.PI) / 180;
    northMullions.push(circleObj(
      Math.cos(rad) * N_OUTER_R,
      N_OUTER_CY + Math.sin(rad) * N_OUTER_R,
      46,
      'mullion'
    ));
  }
}

const walls = [
  // =========================================================================
  // 1. NORTH SEMI-CIRCULAR GLASS ROTUNDA (exact R=1529 outer, R=1019 inner)
  // =========================================================================
  // Protruding North Double-Door Vestibule (rx=-335..+335, ry=1635..1950; 210 HU center door)
  ...mirrorSegs([
    [-335, 1635, -335, 1950, 34, 'shell'],
    [-335, 1950, -108, 1950, 34, 'shell'],
  ]),
  ...northMullions,

  // Concentric Inner Curved Rotunda Partition Arcs (exact R=1019 around (0,242))
  // Wide central opening facing North Vestibule (66..114 deg); wraps cleanly to Central Spine
  ...arcWalls(0, N_INNER_CY, N_INNER_R, 4, 65, 5, 30, 'labwall'),
  ...arcWalls(0, N_INNER_CY, N_INNER_R, 115, 176, 5, 30, 'labwall'),

  // North Rotunda Iconic Circular Columns (exact measured coordinates)
  circleObj(0, 790, 142, 'rotundaCore'),    // Central Rotunda Holo/Chimney Core
  circleObj(-702, 1300, 78, 'pillar'),      // NW Glass Corridor Column
  circleObj(702, 1300, 78, 'pillar'),       // NE Glass Corridor Column

  // =========================================================================
  // 2. CENTRAL TRANSVERSE LAB SPINE (exact rx=±135..±1080, ry=-195..+260)
  // =========================================================================
  // Divides North Rotunda from South Sunken Lab Hall; 270 HU (184 px) center blast-door pass-through
  rectHu(-1080, -135, -195, 260, 'spine'),
  rectHu(135, 1080, -195, 260, 'spine'),

  // =========================================================================
  // 3. WEST & EAST SYMMETRIC PROTRUDING ENTRANCE WINGS (exact rx=±1415..±2290)
  // =========================================================================
  ...mirrorSegs([
    // North wing shoulder joining North Glass Arc (22.5 deg -> -1413, 727) out to NW rounded wing corner
    [-1413, 727, -2060, 727, 36, 'shell'],
    [-2060, 727, -2255, 580, 36, 'shell'],
    [-2255, 580, -2280, 325, 36, 'shell'],
    // Twin-door armored Hammond Logo Monolith Pier between upper & lower wing double doors
    // Upper wing door gap: ry = +120..+325 (139 px) | Lower wing door gap: ry = -410..-205 (139 px)
    [-2280, 120, -2225, -205, 52, 'monolith'],
    // Lower curved wing corner curving smoothly inward into the South Curved Shell
    [-2225, -410, -2140, -585, 36, 'shell'],
    [-2140, -585, -1720, -680, 36, 'shell'],

    // Interior wing short baffle wall separating Wing North Passage from South Balcony Overlook
    [-1560, -155, -1080, -155, 30, 'labwall'],
    // Balcony lower structural pier anchoring the vertical balcony glass wall
    [-1120, -900, -1120, -760, 44, 'labwall'],
  ]),

  // =========================================================================
  // 4. SOUTH SUNKEN LAB HALL, CURVED OUTER SHELL & PROTRUDING FRONT PORTICO
  // =========================================================================
  // Iconic Lower Hall Central Circular Pedestal (exact rx=0, ry=-820)
  circleObj(0, -820, 128, 'labCore'),

  // Sweeping Concave-Convex Curved South Outer Shell (wrapping around the curved side stairways!)
  // Left curve: from (-1720, -680) smoothly down to (-940, -1410)
  ...arcWalls(-940, -680, 780, 180, 266, 5, 36, 'shell'),
  // Right curve: mirror around (+940, -680)
  ...arcWalls(940, -680, 780, 274, 360, 5, 36, 'shell'),

  // South Glass Mullions & Protruding South Front Portico (rx=-305..+305, ry=-1930..-1410)
  // South Panoramic Glass Bays span rx = ±310..±930 along ry = -1410
  ...mirrorSegs([
    [-950, -1410, -880, -1410, 36, 'shell'],
    [-380, -1410, -305, -1410, 36, 'shell'],
    // Portico side walls: upper cheek [-1410..-1615], twin opposing side door gap [-1615..-1820], lower cheek [-1820..-1930]
    [-305, -1410, -305, -1615, 34, 'shell'],
    [-305, -1820, -305, -1930, 34, 'shell'],
    // Portico front corner piers flanking front panoramic glass [-185..+185]
    [-305, -1930, -185, -1930, 34, 'shell'],
  ]),

  // =========================================================================
  // 5. OUTER RING PERIMETER ("包括哈蒙德外部的一圈")
  // =========================================================================
  // 4 Iconic Circular Planter Islands with Olympus Cherry Blossom Trees (exact measured coords!)
  circleObj(-710, 2100, 118, 'planterTree'),   // NW Cherry Blossom Planter
  circleObj(710, 2100, 118, 'planterTree'),    // NE Cherry Blossom Planter
  circleObj(-2020, -1265, 118, 'planterTree'), // SW Cherry Blossom Planter
  circleObj(2020, -1265, 118, 'planterTree'),  // SE Cherry Blossom Planter

  // Outer NW & NE Sweeping Curved Water-Channel Retaining Walls (exact from lower slice!)
  ...arcWalls(0, 142, 2650, 128, 152, 3, 36, 'outer'),
  ...arcWalls(0, 142, 2650, 28, 52, 3, 36, 'outer'),

  // Outer Curved Basin Rim Cliffs (angled natural Olympus valley framing — zero boxy corners!)
  ...mirrorSegs([
    [-3050, 1550, -2100, 2460, 110, 'cliff'],
    [-3050, -1480, -2060, -2460, 110, 'cliff'],
  ]),
];

// Interactive sliding lab doors & breakable panoramic curved glass windows (exact from 3D entities!)
const barriers = [
  // 1. North Main Vestibule Double Sliding Door
  segObj(-108, 1950, 108, 1950, 26, 'door'),

  // 2. Central Spine Iconic 256-wide Pass-Through Blast Door (starts open; closable mid-fight!)
  segObj(-135, -185, 135, -185, 28, 'door', { open: true }),

  // 3. West & East Wing Twin Exterior Double Doors (upper starts open for crisp opening contact)
  segObj(-2280, 325, -2280, 120, 26, 'door', { open: true }),
  segObj(2280, 120, 2280, 325, 26, 'door', { open: true }),
  segObj(-2225, -205, -2225, -410, 26, 'door'),
  segObj(2225, -410, 2225, -205, 26, 'door'),

  // 4. South Front Portico Twin Opposing Side Double Doors
  segObj(-305, -1615, -305, -1820, 26, 'door'),
  segObj(305, -1820, 305, -1615, 26, 'door'),

  // 5. North Semi-Circular Panoramic Curved Glass Curtain Wall (6 real curved glass bays!)
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 24.5, 39.5, 20, 'glass'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 43.5, 57.5, 20, 'glass'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 61.5, 75.5, 20, 'glass'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 104.5, 118.5, 20, 'glass'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 122.5, 136.5, 20, 'glass'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R, 140.5, 155.5, 20, 'glass'),

  // 6. West & East Interior Balcony Glass Walls overlooking Sunken Lab Hall (lab_interior_window_11_bg)
  segObj(-1120, -195, -1120, -760, 20, 'glass'),
  segObj(1120, -760, 1120, -195, 20, 'glass'),

  // 7. South Panoramic Glass Bays + Front Portico Glass Window (olympus_lab_window_11/12/13)
  segObj(-880, -1410, -380, -1410, 20, 'glass'),
  segObj(380, -1410, 880, -1410, 20, 'glass'),
  segObj(-185, -1930, 185, -1930, 20, 'glass'),
];

// Low tactical covers (crouch/slide behind blocks incoming fire; 'rail' passes bullets)
const covers = [
  // --- Sunken Lab Hall Iconic Twin L-Shaped Research Consoles & Center Console (from floor_map!) ---
  rectHu(-560, -455, -970, -520, 'desk'),
  rectHu(-455, -310, -970, -875, 'desk'),
  rectHu(455, 560, -970, -520, 'desk'),
  rectHu(310, 455, -970, -875, 'desk'),
  rectHu(-145, 145, -515, -430, 'desk'),

  // --- West & East Wing Mendoko Lab Desks (exact rx=±1640, ry=+260..+420) ---
  rectHu(-1760, -1660, 180, 420, 'desk'),
  rectHu(1660, 1760, 180, 420, 'desk'),

  // --- North Glass Corridor Curved Supply-Bin Cover Pods (exact cyan bin spots outside NW/NE glass!) ---
  arcBarrier(0, N_OUTER_CY, N_OUTER_R + 310, 45, 55, 36, 'bin'),
  arcBarrier(0, N_OUTER_CY, N_OUTER_R + 310, 125, 135, 36, 'bin'),

  // --- South Curved Outer Reflecting Pool Guardrails (bullets pass through; frames the south arc!) ---
  arcBarrier(0, -340, 1980, 244, 260, 28, 'rail'),
  arcBarrier(0, -340, 1980, 280, 296, 28, 'rail'),

  // --- West & East Outer Ring Courtyard Low Planters / Guardrails ---
  ...mirrorSegs([
    [-2640, 620, -2500, 840, 34, 'planter'],
    [-2640, -620, -2500, -840, 34, 'planter'],
    [-2640, -100, -2640, 100, 30, 'rail'],
  ]),
];

export const hammond = {
  id: 'hammond',
  theme: 'hammond',
  name: '哈蒙德实验室',
  subtitle: '奥林匹斯 · 3D 切片复刻 · 半圆全景玻璃中庭 · 双翼双门 · 外部圆环',
  width: WIDTH,
  height: HEIGHT,
  cx: CX,
  cy: CY,
  scale: SCALE,
  // Keeps high-res antialiased terrain blitting enabled in renderer.js
  floors: [{ kind: 'hammond', x: 0, y: 0, w: WIDTH, h: HEIGHT }],
  walls,
  barriers,
  covers,
  spawns: [
    {
      a: { x: hx(-2820), y: hy(0), angle: 0 },
      b: { x: hx(2820), y: hy(0), angle: Math.PI },
    },
  ],
  spawns3v3: {
    team0: [
      { x: hx(-2820), y: hy(520), angle: 0 },
      { x: hx(-2820), y: hy(0), angle: 0 },
      { x: hx(-2820), y: hy(-520), angle: 0 },
    ],
    team1: [
      { x: hx(2820), y: hy(520), angle: Math.PI },
      { x: hx(2820), y: hy(0), angle: Math.PI },
      { x: hx(2820), y: hy(-520), angle: Math.PI },
    ],
  },
  ringAnchors: [
    { x: hx(0), y: hy(1140) },    // North Curved Glass Rotunda
    { x: hx(0), y: hy(-1120) },   // South Sunken Lab Hall
    { x: hx(-1840), y: hy(-120) },// West Entrance Wing
    { x: hx(1840), y: hy(-120) }, // East Entrance Wing
    { x: hx(0), y: hy(2180) },    // North Outer Concourse
    { x: hx(0), y: hy(-2160) },   // South Cove Overlook
  ],
};

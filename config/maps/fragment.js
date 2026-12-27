export const fragment = {
  id: 'fragment',
  name: '碎片竞技场',
  subtitle: 'Apex 竞技场标准图 · 北翼长街 · 中路广场 · 南翼巷战',
  width: 2400,
  height: 1440,
  walls: [
    // --- West Home Flank & Battery-Reset Retreat Pockets ---
    { x: 340, y: 610, w: 34, h: 220 },
    { x: 430, y: 290, w: 120, h: 36 },
    { x: 430, y: 326, w: 36, h: 124 },
    { x: 430, y: 990, w: 36, h: 124 },
    { x: 430, y: 1114, w: 120, h: 36 },

    // --- East Home Flank (exact mirror across x = 1200) ---
    { x: 2026, y: 610, w: 34, h: 220 },
    { x: 1850, y: 290, w: 120, h: 36 },
    { x: 1934, y: 326, w: 36, h: 124 },
    { x: 1934, y: 990, w: 36, h: 124 },
    { x: 1850, y: 1114, w: 120, h: 36 },

    // --- North Wing (Long Sightline Lane + Mid Divider Walls) ---
    { x: 720, y: 370, w: 230, h: 34 },
    { x: 1450, y: 370, w: 230, h: 34 },
    { x: 1150, y: 150, w: 100, h: 86 },

    // --- Mid Contest Hub (Fragment Central Crossroads) ---
    { x: 760, y: 580, w: 38, h: 280 },
    { x: 1602, y: 580, w: 38, h: 280 },
    { x: 1020, y: 550, w: 110, h: 34 },
    { x: 1270, y: 550, w: 110, h: 34 },
    { x: 1020, y: 856, w: 110, h: 34 },
    { x: 1270, y: 856, w: 110, h: 34 },

    // --- South Wing: SW Urban CQB Building (doorways >= 118px) ---
    { x: 700, y: 1040, w: 120, h: 32 },
    { x: 960, y: 1040, w: 120, h: 32 },
    { x: 700, y: 1072, w: 32, h: 88 },
    { x: 700, y: 1278, w: 230, h: 32 },
    { x: 1048, y: 1072, w: 32, h: 90 },

    // --- South Wing: SE Urban CQB Building (exact mirror) ---
    { x: 1580, y: 1040, w: 120, h: 32 },
    { x: 1320, y: 1040, w: 120, h: 32 },
    { x: 1668, y: 1072, w: 32, h: 88 },
    { x: 1470, y: 1278, w: 230, h: 32 },
    { x: 1320, y: 1072, w: 32, h: 90 },
  ],
  covers: [
    // North Wing sightline peek covers
    { x: 820, y: 176, w: 96, h: 28 },
    { x: 1484, y: 176, w: 96, h: 28 },
    { x: 1140, y: 374, w: 120, h: 26 },

    // Mid Contest Hub & approach covers
    { x: 560, y: 670, w: 28, h: 100 },
    { x: 1812, y: 670, w: 28, h: 100 },
    { x: 1152, y: 706, w: 96, h: 28 },

    // South Central Alley barricade
    { x: 1152, y: 1280, w: 96, h: 28 },

    // Outer Wing Flank low covers
    { x: 220, y: 150, w: 96, h: 28 },
    { x: 2084, y: 150, w: 96, h: 28 },
    { x: 220, y: 1262, w: 96, h: 28 },
    { x: 2084, y: 1262, w: 96, h: 28 },
  ],
  spawns: [
    {
      a: { x: 160, y: 720, angle: 0 },
      b: { x: 2240, y: 720, angle: Math.PI },
    },
  ],
  spawns3v3: {
    team0: [
      { x: 160, y: 420, angle: 0 },
      { x: 160, y: 720, angle: 0 },
      { x: 160, y: 1020, angle: 0 },
    ],
    team1: [
      { x: 2240, y: 420, angle: Math.PI },
      { x: 2240, y: 720, angle: Math.PI },
      { x: 2240, y: 1020, angle: Math.PI },
    ],
  },
  ringAnchors: [
    { x: 1200, y: 720 },
    { x: 1200, y: 300 },
    { x: 1200, y: 1160 },
    { x: 900, y: 720 },
    { x: 1500, y: 720 },
  ],
};

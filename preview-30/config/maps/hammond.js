// Olympus — Hammond Labs (Interior + Immediate Outer Concourse Ring)
// Scale: 3840 x 2560 (96 x 64 navGrid cells @ 40px), centered at (1920, 1280).
// Symmetric across x = 1920 for fair 3v3 Arenas; distinct North (Waterfall panoramic glass lobby)
// vs South (terrace water cove & back corridor) matching Apex Legends Olympus Hammond Labs.

export const hammond = {
  id: 'hammond',
  theme: 'hammond',
  name: '哈蒙德实验室',
  subtitle: '奥林匹斯 · 圆形主中庭 · 双侧实验隔间 · 全景玻璃外环',
  width: 3840,
  height: 2560,
  cx: 1920,
  cy: 1280,

  // Architectural floor zones (used by paintHammond + keeps smooth high-res canvas rendering)
  floors: [
    // Interior main atrium & side lab rooms
    { kind: 'atrium', x: 1408, y: 608, w: 1024, h: 1344 },
    { kind: 'lab', x: 1048, y: 1048, w: 312, h: 464 },
    { kind: 'lab', x: 2480, y: 1048, w: 312, h: 464 },
  ],

  // Solid full-height walls (block movement, bullets & line of sight)
  walls: [
    // --- Central Core Column ("PS5" Chimney / Reactor Plinth) ---
    { x: 1760, y: 1120, w: 320, h: 320, kind: 'core' },

    // --- North Panoramic Curved Lobby Crown (y = 560..608) ---
    // Gaps: NW glass [1520..1744], North Main Door [1824..2016], NE glass [2096..2320]
    { x: 1360, y: 560, w: 160, h: 48, kind: 'shell' },
    { x: 1744, y: 560, w: 80, h: 48, kind: 'shell' },
    { x: 2016, y: 560, w: 80, h: 48, kind: 'shell' },
    { x: 2320, y: 560, w: 160, h: 48, kind: 'shell' },

    // --- NW & NE Curved Shell Shoulders (stepped arc down to y = 768; 232px archway to y = 1000) ---
    { x: 1360, y: 608, w: 48, h: 160, kind: 'shell' },
    { x: 1120, y: 720, w: 240, h: 48, kind: 'shell' },
    { x: 2432, y: 608, w: 48, h: 160, kind: 'shell' },
    { x: 2480, y: 720, w: 240, h: 48, kind: 'shell' },

    // --- South Curved Back Concourse Crown (y = 1952..2000) ---
    // Gaps: SW glass [1520..1744], South Main Door [1824..2016], SE glass [2096..2320]
    { x: 1360, y: 1952, w: 160, h: 48, kind: 'shell' },
    { x: 1744, y: 1952, w: 80, h: 48, kind: 'shell' },
    { x: 2016, y: 1952, w: 80, h: 48, kind: 'shell' },
    { x: 2320, y: 1952, w: 160, h: 48, kind: 'shell' },

    // --- SW & SE Curved Shell Shoulders (mirror of NW & NE; 232px archway from y = 1560 to 1792) ---
    { x: 1360, y: 1792, w: 48, h: 160, kind: 'shell' },
    { x: 1120, y: 1792, w: 240, h: 48, kind: 'shell' },
    { x: 2432, y: 1792, w: 48, h: 160, kind: 'shell' },
    { x: 2480, y: 1792, w: 240, h: 48, kind: 'shell' },

    // --- West Enclosed Side Lab Room (Hammond Iconic Antechamber, x = 1000..1408, y = 1000..1560) ---
    // North wall with breakable glass window [1120..1264]
    { x: 1000, y: 1000, w: 120, h: 48, kind: 'labwall' },
    { x: 1264, y: 1000, w: 144, h: 48, kind: 'labwall' },
    // South wall with breakable glass window [1120..1264]
    { x: 1000, y: 1512, w: 120, h: 48, kind: 'labwall' },
    { x: 1264, y: 1512, w: 144, h: 48, kind: 'labwall' },
    // Outer West face with sliding door [1184..1376]
    { x: 1000, y: 1048, w: 48, h: 136, kind: 'shell' },
    { x: 1000, y: 1376, w: 48, h: 136, kind: 'shell' },
    // Inner Atrium partition wall with sliding door [1184..1376]
    { x: 1360, y: 1048, w: 48, h: 136, kind: 'labwall' },
    { x: 1360, y: 1376, w: 48, h: 136, kind: 'labwall' },

    // --- East Enclosed Side Lab Room (exact mirror across x = 1920, x = 2432..2840) ---
    // North wall with breakable glass window [2576..2720]
    { x: 2432, y: 1000, w: 144, h: 48, kind: 'labwall' },
    { x: 2720, y: 1000, w: 120, h: 48, kind: 'labwall' },
    // South wall with breakable glass window [2576..2720]
    { x: 2432, y: 1512, w: 144, h: 48, kind: 'labwall' },
    { x: 2720, y: 1512, w: 120, h: 48, kind: 'labwall' },
    // Outer East face with sliding door [1184..1376]
    { x: 2792, y: 1048, w: 48, h: 136, kind: 'shell' },
    { x: 2792, y: 1376, w: 48, h: 136, kind: 'shell' },
    // Inner Atrium partition wall with sliding door [1184..1376]
    { x: 2432, y: 1048, w: 48, h: 136, kind: 'labwall' },
    { x: 2432, y: 1376, w: 48, h: 136, kind: 'labwall' },

    // --- Outer Ring: North Waterfall Approach Baffle & South Cove Bridge Kiosk ---
    { x: 1760, y: 200, w: 320, h: 56, kind: 'outer' },
    { x: 1800, y: 2304, w: 240, h: 56, kind: 'kiosk' },

    // --- Outer Ring: West Courtyard Arc Retaining Walls & Supply Pod ---
    { x: 560, y: 1184, w: 128, h: 192, kind: 'pod' },
    { x: 600, y: 640, w: 160, h: 56, kind: 'outer' },
    { x: 600, y: 696, w: 56, h: 144, kind: 'outer' },
    { x: 600, y: 1864, w: 160, h: 56, kind: 'outer' },
    { x: 600, y: 1720, w: 56, h: 144, kind: 'outer' },

    // --- Outer Ring: East Courtyard Arc Retaining Walls & Supply Pod (exact mirror) ---
    { x: 3152, y: 1184, w: 128, h: 192, kind: 'pod' },
    { x: 3080, y: 640, w: 160, h: 56, kind: 'outer' },
    { x: 3184, y: 696, w: 56, h: 144, kind: 'outer' },
    { x: 3080, y: 1864, w: 160, h: 56, kind: 'outer' },
    { x: 3184, y: 1720, w: 56, h: 144, kind: 'outer' },

    // --- Outer Basin Perimeter Corner Cliffs (frames the circular Hammond depression) ---
    // NW Basin Rim
    { x: 0, y: 0, w: 480, h: 200, kind: 'cliff' },
    { x: 0, y: 200, w: 200, h: 200, kind: 'cliff' },
    // NE Basin Rim
    { x: 3360, y: 0, w: 480, h: 200, kind: 'cliff' },
    { x: 3640, y: 200, w: 200, h: 200, kind: 'cliff' },
    // SW Basin Rim
    { x: 0, y: 2360, w: 480, h: 200, kind: 'cliff' },
    { x: 0, y: 2160, w: 200, h: 200, kind: 'cliff' },
    // SE Basin Rim
    { x: 3360, y: 2360, w: 480, h: 200, kind: 'cliff' },
    { x: 3640, y: 2160, w: 200, h: 200, kind: 'cliff' },
  ],

  // Interactive sliding lab doors & breakable panoramic glass windows
  barriers: [
    // Main North & South Double Sliding Doors
    { kind: 'door', x: 1824, y: 568, w: 192, h: 32 },
    { kind: 'door', x: 1824, y: 1960, w: 192, h: 32 },

    // West & East Outer Lab Entry Sliding Doors (start open for crisp opening contact, closable)
    { kind: 'door', x: 1008, y: 1184, w: 32, h: 192, open: true },
    { kind: 'door', x: 2800, y: 1184, w: 32, h: 192, open: true },

    // West & East Side-Room Inner Sliding Doors (opening into Central Atrium)
    { kind: 'door', x: 1368, y: 1184, w: 32, h: 192 },
    { kind: 'door', x: 2440, y: 1184, w: 32, h: 192 },

    // North Panoramic Curved Lobby Glass Bays
    { kind: 'glass', x: 1520, y: 572, w: 224, h: 24 },
    { kind: 'glass', x: 2096, y: 572, w: 224, h: 24 },

    // South Terrace Glass Observation Bays
    { kind: 'glass', x: 1520, y: 1964, w: 224, h: 24 },
    { kind: 'glass', x: 2096, y: 1964, w: 224, h: 24 },

    // Side-Room North & South Observation Windows
    { kind: 'glass', x: 1120, y: 1012, w: 144, h: 24 },
    { kind: 'glass', x: 1120, y: 1524, w: 144, h: 24 },
    { kind: 'glass', x: 2576, y: 1012, w: 144, h: 24 },
    { kind: 'glass', x: 2576, y: 1524, w: 144, h: 24 },
  ],

  // Low tactical covers (blocks movement; crouch/slide behind them blocks incoming fire; 'rail' passes bullets)
  covers: [
    // --- Interior: North Reception Desk & South Split Bio-Consoles ---
    { x: 1720, y: 800, w: 400, h: 48, kind: 'desk' },
    { x: 1560, y: 1680, w: 200, h: 48, kind: 'desk' },
    { x: 2080, y: 1680, w: 200, h: 48, kind: 'desk' },

    // --- Interior: Central Atrium Flanking Lab Consoles (160px clear of side doors & 152px clear of core) ---
    { x: 1568, y: 1200, w: 40, h: 160, kind: 'desk' },
    { x: 2232, y: 1200, w: 40, h: 160, kind: 'desk' },

    // --- Outer Ring: North Terrace Planters (flanking Waterfall approach) ---
    { x: 1240, y: 280, w: 192, h: 48, kind: 'planter' },
    { x: 2408, y: 280, w: 192, h: 48, kind: 'planter' },

    // --- Outer Ring: South Cove Glass Guardrails (open sightline over south terrace) ---
    { x: 1240, y: 2232, w: 200, h: 40, kind: 'rail' },
    { x: 2400, y: 2232, w: 200, h: 40, kind: 'rail' },

    // --- Outer Ring: Diagonal Curved Apron Planters (NW / NE / SW / SE) ---
    { x: 840, y: 480, w: 160, h: 48, kind: 'planter' },
    { x: 2840, y: 480, w: 160, h: 48, kind: 'planter' },
    { x: 840, y: 2032, w: 160, h: 48, kind: 'planter' },
    { x: 2840, y: 2032, w: 160, h: 48, kind: 'planter' },

    // --- Outer Ring: West & East Courtyard Guardrails ---
    { x: 360, y: 940, w: 144, h: 40, kind: 'rail' },
    { x: 360, y: 1580, w: 144, h: 40, kind: 'rail' },
    { x: 3336, y: 940, w: 144, h: 40, kind: 'rail' },
    { x: 3336, y: 1580, w: 144, h: 40, kind: 'rail' },
  ],

  spawns: [
    {
      a: { x: 240, y: 1280, angle: 0 },
      b: { x: 3600, y: 1280, angle: Math.PI },
    },
  ],

  spawns3v3: {
    team0: [
      { x: 240, y: 760, angle: 0 },
      { x: 240, y: 1280, angle: 0 },
      { x: 240, y: 1800, angle: 0 },
    ],
    team1: [
      { x: 3600, y: 760, angle: Math.PI },
      { x: 3600, y: 1280, angle: Math.PI },
      { x: 3600, y: 1800, angle: Math.PI },
    ],
  },

  ringAnchors: [
    { x: 1920, y: 960 },  // North Atrium Lobby
    { x: 1920, y: 1600 }, // South Atrium Back Hall
    { x: 1580, y: 1280 }, // West Atrium Core Side
    { x: 2260, y: 1280 }, // East Atrium Core Side
    { x: 1920, y: 400 },  // North Outer Terrace
    { x: 1920, y: 2160 }, // South Outer Cove Plaza
  ],
};

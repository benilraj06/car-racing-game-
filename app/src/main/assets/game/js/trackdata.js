// Track layouts: closed loops of control points [x, z, elevation] in meters.
// Each track references a visual theme (see themes.js).
export const TRACKS = [
  {
    id: 'coast',
    name: 'Sunset Coast',
    desc: 'Flowing seaside curves at golden hour',
    theme: 'coast',
    width: 16,
    points: [
      [0, 0, 0], [200, 0, 0], [340, 40, 2], [400, 160, 4], [360, 300, 6], [240, 360, 6],
      [120, 320, 4], [60, 220, 2], [-40, 200, 0], [-120, 300, 2], [-260, 320, 4],
      [-360, 220, 4], [-340, 80, 2], [-200, 20, 0],
    ],
  },
  {
    id: 'alpine',
    name: 'Alpine Pass',
    desc: 'Snowy mountain climbs and hairpins',
    theme: 'alpine',
    width: 15,
    points: [
      [0, 0, 0], [250, -20, 8], [420, 60, 18], [460, 220, 24], [350, 320, 20], [200, 260, 12],
      [150, 380, 10], [0, 440, 14], [-180, 400, 20], [-300, 260, 16], [-220, 140, 8],
      [-320, 20, 4], [-180, -40, 0],
    ],
  },
  {
    id: 'city',
    name: 'Neon City',
    desc: 'Night street circuit with sharp corners',
    theme: 'city',
    width: 16,
    points: [
      [0, 0, 0], [300, 0, 0], [370, 40, 0], [390, 120, 0], [390, 240, 0], [360, 310, 0],
      [280, 330, 0], [160, 330, 0], [100, 290, 0], [80, 220, 0], [40, 170, 0], [-60, 170, 0],
      [-100, 220, 0], [-120, 300, 0], [-180, 340, 0], [-290, 340, 0], [-350, 290, 0],
      [-360, 110, 0], [-330, 30, 0], [-250, 0, 0],
    ],
  },
  {
    id: 'desert',
    name: 'Desert Canyon',
    desc: 'Blazing straights between red mesas',
    theme: 'desert',
    width: 17,
    points: [
      [0, 0, 0], [400, 0, 2], [560, 80, 6], [580, 240, 10], [460, 320, 8], [300, 260, 4],
      [180, 330, 2], [0, 360, 6], [-200, 300, 10], [-300, 160, 6], [-220, 60, 2],
    ],
  },
];

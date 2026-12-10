// Each building gets its own colour, like lines on a transit map, so a code is
// recognisable before it is read. The colour only ever sits behind the code
// itself; it never carries status.
const COLOURS = [
  '#0f766e', // teal
  '#3949ab', // indigo
  '#c2410c', // burnt orange
  '#86397f', // plum
  '#946200', // ochre
  '#24639f', // steel blue
  '#b0245e', // magenta
  '#6b4a2f', // walnut
  '#0b7285', // lagoon
  '#5f3dc4', // violet
  '#4d5b17', // olive
  '#9c3d2a', // brick
];

// NJIT's buildings in alphabetical order, so neighbours in the chip row and
// the lists never share a colour. Anything new falls back to a hash.
const KNOWN = ['CAB', 'CAMP', 'CKB', 'COLT', 'CTR', 'CULM', 'DHRH', 'ECEC', 'FENS', 'FMH', 'GITC', 'HUD',
  'KUPF', 'MALL', 'ME', 'TIER', 'WEC', 'WEST'];

export function buildingColour(code) {
  const known = KNOWN.indexOf(code);
  if (known >= 0) return COLOURS[known % COLOURS.length];
  let h = 0;
  for (const ch of String(code || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}

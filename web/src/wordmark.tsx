// The Git Mirror wordmark, drawn as square pixels on a 5×7 grid.
// Pure SVG, so it ships without a font and stays crisp at any size.
const GLYPHS: Record<string, string[]> = {
  G: ['#####', '#....', '#....', '#.###', '#...#', '#...#', '#####'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  O: ['#####', '#...#', '#...#', '#...#', '#...#', '#...#', '#####'],
  ' ': ['..', '..', '..', '..', '..', '..', '..'],
};

export function Wordmark({ text = 'GIT MIRROR', height = 22, title = 'Git Mirror' }: { text?: string; height?: number; title?: string }) {
  const rects: preact.JSX.Element[] = [];
  let x = 0;
  for (const ch of text) {
    const g = GLYPHS[ch] ?? GLYPHS[' '];
    g.forEach((row, y) => {
      for (let i = 0; i < row.length; i++) if (row[i] === '#') rects.push(<rect key={`${x + i}-${y}`} x={x + i} y={y} width={1.02} height={1.02} />);
    });
    x += g[0].length + 1;
  }
  const w = x - 1;
  return (
    <svg class="wordmark" viewBox={`0 0 ${w} 7`} height={height} width={(height * w) / 7} role="img" aria-label={title} shape-rendering="crispEdges">
      <title>{title}</title>
      <g fill="currentColor">{rects}</g>
    </svg>
  );
}

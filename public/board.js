/* 윷판 좌표와 정적 SVG 그리기 */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const S = 96; // 칸 간격
  const L = 80; // 판 왼쪽/위 여백
  const R = L + S * 5; // 560

  const POS = {};
  for (let i = 0; i <= 5; i++) POS[i] = [R, R - S * i];
  for (let i = 6; i <= 10; i++) POS[i] = [R - S * (i - 5), L];
  for (let i = 11; i <= 15; i++) POS[i] = [L, L + S * (i - 10)];
  for (let i = 16; i <= 19; i++) POS[i] = [L + S * (i - 15), R];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const C = [320, 320];
  POS[20] = lerp(POS[5], C, 1 / 3);
  POS[21] = lerp(POS[5], C, 2 / 3);
  POS[22] = C;
  POS[23] = lerp(C, POS[15], 1 / 3);
  POS[24] = lerp(C, POS[15], 2 / 3);
  POS[25] = lerp(POS[10], C, 1 / 3);
  POS[26] = lerp(POS[10], C, 2 / 3);
  POS[27] = lerp(C, POS[0], 1 / 3);
  POS[28] = lerp(C, POS[0], 2 / 3);
  POS[99] = [606, 606]; // 완주(나가기) 표시 위치

  const BIG = new Set([0, 5, 10, 15, 22]);
  const LABELS = { 0: '참먹이', 5: '모', 10: '뒷모', 15: '찌모', 22: '방' };

  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  function build(svg) {
    svg.innerHTML = '';
    const defs = el('defs', {}, svg);
    const pat = el('pattern', { id: 'weave', width: 14, height: 14, patternUnits: 'userSpaceOnUse' }, defs);
    el('rect', { width: 14, height: 14, fill: '#d9b77e' }, pat);
    el('path', { d: 'M0 3.5h14M0 10.5h14', stroke: '#c9a265', 'stroke-width': 3 }, pat);
    el('path', { d: 'M3.5 0v7M10.5 7v7', stroke: '#e6c893', 'stroke-width': 2, opacity: 0.7 }, pat);
    const glow = el('radialGradient', { id: 'matShade', cx: '50%', cy: '45%', r: '70%' }, defs);
    el('stop', { offset: '55%', 'stop-color': '#000', 'stop-opacity': 0 }, glow);
    el('stop', { offset: '100%', 'stop-color': '#3a2410', 'stop-opacity': 0.35 }, glow);

    // 멍석
    el('rect', { x: 16, y: 16, width: 608, height: 608, rx: 26, fill: 'url(#weave)' }, svg);
    el('rect', { x: 16, y: 16, width: 608, height: 608, rx: 26, fill: 'url(#matShade)' }, svg);
    el('rect', { x: 26, y: 26, width: 588, height: 588, rx: 20, fill: 'none', stroke: '#7a4a1e', 'stroke-width': 3, 'stroke-dasharray': '2 7', opacity: 0.6 }, svg);

    // 길
    const lines = el('g', { class: 'lines' }, svg);
    el('rect', { x: L, y: L, width: S * 5, height: S * 5, fill: 'none' }, lines);
    el('line', { x1: POS[5][0], y1: POS[5][1], x2: POS[15][0], y2: POS[15][1] }, lines);
    el('line', { x1: POS[10][0], y1: POS[10][1], x2: POS[0][0], y2: POS[0][1] }, lines);

    // 칸
    const nodes = el('g', { class: 'nodes' }, svg);
    for (let i = 0; i <= 28; i++) {
      const [x, y] = POS[i];
      const g = el('g', { class: 'node' + (BIG.has(i) ? ' big' : ''), 'data-node': i, transform: `translate(${x} ${y})` }, nodes);
      el('circle', { r: BIG.has(i) ? 25 : 17, class: 'spot' }, g);
      el('circle', { r: BIG.has(i) ? 19 : 0, class: 'spot-inner' }, g);
    }
    for (const [i, text] of Object.entries(LABELS)) {
      const [x, y] = POS[i];
      const dy = i == 22 ? 44 : y > 300 ? 46 : -36;
      const dx = i == 0 ? -52 : 0; // 오른쪽 아래는 완주 표시 자리
      el('text', { x: x + dx, y: y + dy, class: 'node-label' }, svg).textContent = text;
    }

    // 동적 레이어
    el('g', { id: 'layer-targets' }, svg);
    el('g', { id: 'layer-path' }, svg);
    el('g', { id: 'layer-pieces' }, svg);
  }

  window.Board = { POS, build, el };
})();

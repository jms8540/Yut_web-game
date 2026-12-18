'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, HOME, DONE } = require('../server/game');
const { AUGMENTS, AUG_BY_ID } = require('../server/augments');

/** a의 차례가 n번 돌아오도록 진행 (시작 시점에 이미 1턴). 8번째 차례엔 증강 선택 단계가 열리지만 이 헬퍼는 신경 쓰지 않고 넘어간다 */
function advanceTurns(g, n) {
  while (g.aug.a[0].turns < n) g.nextTurn();
}

const P = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const piece = (pos, trail = pos === HOME ? [] : [pos]) => ({ pos, trail, stuck: 0 });

/** 증강전 게임을 만들고 원하는 증강을 쥐여 준 뒤, 판의 특수 칸은 비운다 */
function augGame(augA, augB = 'reroll', players = P, n = 4) {
  const g = new Game(players, n, { augments: true });
  for (const [pid, id] of [[players[0].id, augA], [players[1].id, augB]]) g.offers[pid] = [id];
  for (const p of players.slice(2)) g.offers[p.id] = [g.offers[p.id][0]];
  g.tiles = {};
  for (const p of players) g.pick(p.id, g.offers[p.id][0]);
  g.tiles = {};
  for (const s of g.sides) for (const p of g.pieces[s]) Object.assign(p, piece(HOME));
  return g;
}
const give = (g, ...rs) => {
  g.pending = rs;
  g.phase = 'move';
};

test('증강은 30종, 서로 다른 id', () => {
  assert.equal(AUGMENTS.length, 30);
  assert.equal(new Set(AUGMENTS.map((a) => a.id)).size, 30);
});

test('드래프트: 3장씩, 서로 겹치지 않음, 다 고르면 시작', () => {
  const g = new Game([...P, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }], 4, { augments: true });
  assert.equal(g.phase, 'draft');
  const all = Object.values(g.offers).flat();
  assert.equal(all.length, 12);
  assert.equal(new Set(all).size, 12);
  assert.throws(() => g.throw('a'));
  assert.throws(() => g.pick('a', g.offers.b[0]));
  for (const pid of g.order) g.pick(pid, g.offers[pid][1]);
  assert.equal(g.phase, 'throw');
  assert.equal(Object.keys(g.tiles).length, 5);
});

test('방패: 주기마다 충전, 잡히지 않고 상대는 한 칸 앞에 멈춤', () => {
  const g = augGame('reroll', 'shield');
  g.aug.b[0].charges = 1;
  g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
  g.pieces.a[0] = piece(2, [1, 2]);
  give(g, 2);
  g.move('a', 0, 2);
  assert.equal(g.pieces.b[0].pos, 4, '방패로 살아남음');
  assert.equal(g.pieces.a[0].pos, 3, '한 칸 앞에 멈춤');
  assert.equal(g.aug.b[0].charges, 0);
  // 충전 주기
  const h = augGame('shield');
  const every = AUG_BY_ID.shield.every;
  advanceTurns(h, every - 1);
  assert.equal(h.aug.a[0].charges, 0);
  advanceTurns(h, every);
  assert.equal(h.aug.a[0].charges, 1);
});

test('안전지대: 모서리의 말은 잡히지 않음', () => {
  const g = augGame('reroll', 'safezone');
  g.pieces.b[0] = piece(5, [1, 2, 3, 4, 5]);
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  give(g, 2);
  g.move('a', 0, 3);
  assert.equal(g.pieces.b[0].pos, 5);
  assert.equal(g.pieces.a[0].pos, 4);
});

test('연타: 주기마다 추가 던지기', () => {
  const g = augGame('doublethrow');
  advanceTurns(g, AUG_BY_ID.doublethrow.every);
  if (g.phase === 'draft') g.pick('a', g.offers.a[0]); // 8번째 차례엔 증강을 한 장 더 고른다
  assert.equal(g.current, 'a');
  assert.equal(g.bonus, 1);
  let i = 0;
  const seq = [0.1, 0.1, 0.9, 0.9, 0.1, 0.1, 0.9, 0.9]; // 개, 개
  g.rng = () => seq[i++];
  g.throw('a');
  assert.equal(g.phase, 'throw', '한 번 더');
  g.throw('a');
  assert.equal(g.phase, 'move');
  assert.deepEqual(g.pending, [2, 2]);
});

test('이동 보정: 질주·짐꾼', () => {
  let g = augGame('sprint');
  give(g, 3);
  assert.equal(g.legalMoves()[0].dest, 4, '걸 → 4칸');
  g = augGame('porter');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.pieces.a[1] = piece(3, [1, 2, 3]);
  give(g, 1);
  assert.equal(g.legalMoves().find((m) => m.from === 3).dest, 5);
});

test('지름길 달인: 모서리를 지나가도 꺾음', () => {
  const g = augGame('shortcut');
  g.pieces.a[0] = piece(4, [1, 2, 3, 4]);
  give(g, 3);
  assert.deepEqual(g.legalMoves().find((m) => m.from === 4).path, [5, 20, 21]);
});

test('전화위복: 도·빽도가 걸로', () => {
  const g = augGame('blessing');
  let i = 0;
  g.rng = () => (i++ % 4 === 0 ? 0.1 : 0.9);
  g.throw('a');
  assert.deepEqual(g.pending, [3]);
  assert.equal(g.phase, 'move', '걸이라 바로 이동');
  const h = augGame('blessing');
  let j = 0;
  h.rng = () => (j++ % 4 === 0 ? 0.9 : 0.1); // 평평한 면 1개 → 도 (빽도 아님)
  h.throw('a');
  assert.ok([3].includes(h.pending[0]) || h.pending[0] > 1, '도도 걸로');
});

test('사냥꾼: 잡으면 두 번 더 / 복수심: 잡히면 다음 차례 한 번 더', () => {
  const g = augGame('hunter', 'revenge');
  g.pieces.a[0] = piece(2, [1, 2]);
  g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
  give(g, 2);
  g.move('a', 0, 2);
  assert.equal(g.phase, 'throw');
  assert.equal(g.bonus, 1, '하나는 바로 쓰고 하나 남음');
  assert.equal(g.aug.b[0].revenge, true);
  g.pending = [];
  g.nextTurn();
  assert.equal(g.current, 'b');
  assert.equal(g.bonus, 1);
});

test('사냥꾼 재사용 대기: 발동 후 쉬는 동안엔 한 번만 더', () => {
  const g = augGame('hunter');
  const hit = () => {
    g.pieces.a[0] = piece(2, [1, 2]);
    g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
    give(g, 2);
    g.move('a', 0, 2);
  };
  hit();
  assert.equal(g.bonus, 1, '처음엔 두 번 더(하나 사용 중)');
  g.bonus = 0;
  hit();
  assert.equal(g.bonus, 0, '쉬는 중엔 기본 한 번만');
});

test('함정: 구덩이는 2칸 뒤로, 면역이면 무시', () => {
  let g = augGame('reroll');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.tiles = { 6: 'pit' };
  give(g, 3);
  g.move('a', 0, 3);
  assert.equal(g.pieces.a[0].pos, 4);
  assert.equal(g.tiles[6], undefined);
  assert.equal(Object.values(g.tiles).length, 1, '다른 칸으로 옮겨감');
  g = augGame('immune');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.tiles = { 6: 'pit' };
  give(g, 3);
  g.move('a', 0, 3);
  assert.equal(g.pieces.a[0].pos, 6);
});

test('함정: 끈끈이에 붙으면 다음 내 차례에 못 움직임', () => {
  const g = augGame('reroll');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.tiles = { 5: 'sticky' }; // 테스트용으로 모서리에 직접 배치
  give(g, 2, 2);
  g.move('a', 0, 3);
  assert.ok(g.pieces.a[0].stuck > 0);
  assert.ok(g.legalMoves().every((m) => m.from !== 5), '이번 차례에도 못 움직임');
  g.move('a', 0, HOME);
  assert.equal(g.current, 'b');
  g.nextTurn(); // 다시 a 차례
  give(g, 2);
  assert.ok(g.legalMoves().every((m) => m.from !== 5), '다음 차례에도 묶임');
  g.pending = [];
  g.nextTurn(); g.nextTurn();
  give(g, 2);
  assert.ok(g.legalMoves().some((m) => m.from === 5), '그다음엔 풀림');
});

test('좋은 칸: 순풍 2칸 더, 기회 한 번 더', () => {
  let g = augGame('reroll');
  g.pieces.a[0] = piece(2, [1, 2]);
  g.tiles = { 3: 'wind' };
  give(g, 1);
  g.move('a', 0, 2);
  assert.equal(g.pieces.a[0].pos, 5);
  g = augGame('reroll');
  g.pieces.a[0] = piece(2, [1, 2]);
  g.tiles = { 3: 'chance' };
  give(g, 1);
  g.move('a', 0, 2);
  assert.equal(g.current, 'a');
  assert.equal(g.phase, 'throw');
});

test('능동: 마음대로·다시 던지기·훼방·돌풍', () => {
  let g = augGame('choose');
  g.useAbility('a', 'choose', 3);
  assert.deepEqual(g.pending, [3]);
  assert.throws(() => g.useAbility('a', 'choose', 3), /쓸 수 없/);

  g = augGame('reroll');
  g.aug.a[0].charges = 1;
  give(g, 1);
  g.useAbility('a', 'reroll');
  assert.equal(g.aug.a[0].charges, 0);
  assert.notEqual(g.lastThrow, null);

  g = augGame('jinx');
  g.aug.a[0].charges = 1;
  g.useAbility('a', 'jinx');
  g.pending = [];
  g.nextTurn();
  let i = 0;
  const seq = [0.1, 0.1, 0.1, 0.9]; // 걸 → 도(두 칸 줄어듦)
  g.rng = () => seq[i++];
  g.throw('b');
  assert.deepEqual(g.pending, [1]);

  g = augGame('gust');
  g.aug.a[0].charges = 1;
  g.pieces.b[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.useAbility('a', 'gust');
  assert.equal(g.pieces.b[0].pos, 5, '두 칸 뒤로');
  assert.equal(g.pieces.b[0].trail.length, 5);
  g.aug.a[0].charges = 1;
  g.pieces.b[0] = piece(2, [1, 2]);
  g.useAbility('a', 'gust');
  assert.equal(g.pieces.b[0].pos, 1, '두 칸이 안 되면 한 칸');
});

test('첫걸음: 말 두 개가 업힌 채 걸 자리(3번 칸)에서 시작', () => {
  const g = new Game(P, 4, { augments: true });
  g.offers.a = ['headstart'];
  g.pick('a', 'headstart');
  g.pick('b', g.offers.b[0]);
  assert.equal(g.pieces.a.filter((p) => p.pos === 3).length, 2);
});

test('증강전 자동 진행: 개인전·팀전 모두 끝까지 돈다', () => {
  const TEAM = [
    { id: 'a1', name: 'A1', side: 't0' }, { id: 'b1', name: 'B1', side: 't1' },
    { id: 'a2', name: 'A2', side: 't0' }, { id: 'b2', name: 'B2', side: 't1' },
  ];
  for (let k = 0; k < 200; k++) {
    const g = new Game(k % 2 ? TEAM : [...P, { id: 'c', name: 'C' }], 4, { augments: true });
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 8000) g.autoStep();
    assert.equal(g.phase, 'over', `${k}번째 판이 끝나지 않음`);
  }
});

test('빙결: 상대 말이 얼어 다음 차례에 못 움직이고, 한 번 지나면 풀림', () => {
  const g = augGame('freeze');
  g.aug.a[0].charges = 1;
  g.pieces.b[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(g.canUse('a', 'freeze'), true);
  g.useAbility('a', 'freeze');
  assert.equal(g.pieces.b[0].stuck, 1);
  assert.equal(g.aug.a[0].charges, 0);
  g.pending = [];
  g.nextTurn(); // b 차례
  g.pieces.b[1] = piece(HOME);
  give(g, 1);
  assert.ok(g.legalMoves().every((m) => m.from !== 7), '얼어붙은 말은 못 움직임');
  g.nextTurn();
  assert.equal(g.pieces.b[0].stuck, 0, 'b 차례가 끝나면 풀림');
});

test('함정술사: 상대 말 앞 1~3칸에 구덩이를 놓음', () => {
  const g = augGame('trapper');
  g.aug.a[0].charges = 1;
  g.pieces.b[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.useAbility('a', 'trapper');
  const nodes = Object.entries(g.tiles);
  assert.equal(nodes.length, 2, '구덩이 + 끈끈이');
  assert.deepEqual(nodes.map((n) => n[1]).sort(), ['pit', 'sticky']);
  assert.ok(nodes.every(([n]) => [8, 9].includes(Number(n))), '8~9칸(10은 모서리라 제외)');
  // 내 편 말은 걸리지 않는다
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  const [node] = nodes.find(([, t]) => t === 'pit');
  g.pieces.b[0] = piece(HOME);
  g.pieces.b[1] = piece(HOME);
  give(g, Number(node) - 7);
  g.move('a', 0, 7);
  assert.equal(g.pieces.a[0].pos, Number(node), '내 함정엔 걸리지 않음');
});

test('함정술사: 판 위에 상대 말이 없으면 쓸 수 없음', () => {
  const g = augGame('trapper');
  g.aug.a[0].charges = 1;
  assert.equal(g.canUse('a', 'trapper'), false);
});

test('번개: 상대 말을 처음으로 돌려보내고, 방패는 못 뚫음', () => {
  const g = augGame('lightning', 'shield');
  g.aug.a[0].charges = 1;
  g.pieces.b[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.aug.b[0].charges = 1;
  assert.equal(g.canUse('a', 'lightning'), false, '방패 보호 중');
  g.aug.b[0].charges = 0;
  assert.equal(g.canUse('a', 'lightning'), true);
  g.useAbility('a', 'lightning');
  assert.equal(g.pieces.b[0].pos, HOME);
  assert.equal(g.bonus, 0, '추가 던지기 없음');
});

test('약탈자: 상대 말을 잡으면 충전된 능동 증강의 충전만 없애고 나는 얻지 않음', () => {
  const g = augGame('plunder', 'gust');
  g.aug.b[0].charges = 1;
  g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
  g.pieces.a[0] = piece(2, [1, 2]);
  give(g, 2);
  g.move('a', 0, 2);
  assert.equal(g.pieces.b[0].pos, HOME, '잡힘');
  assert.equal(g.aug.b[0].charges, 0, '상대 충전이 사라짐');
  assert.equal(g.ready('a', 'plunder'), false, '발동 후 쉼');
});

test('약탈자: 빼앗을 게 없으면 대신 한 번 더 던짐, 10턴 쉼', () => {
  const g = augGame('plunder');
  g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
  g.pieces.a[0] = piece(2, [1, 2]);
  give(g, 2);
  g.move('a', 0, 2);
  assert.equal(g.bonus, 1, '잡기 한 번 + 약탈 한 번 = 던지기 2번 중 1번은 대기');
  assert.equal(g.phase, 'throw');
  assert.equal(g.pending.length, 0);
  assert.equal(g.ready('a', 'plunder'), false);
});

test('쌍마차: 새 말을 낼 때 두 개가 함께 나와 업히고, 6턴 쉼', () => {
  const g = augGame('quickstart');
  give(g, 2, 2);
  const m = g.legalMoves().find((x) => x.from === HOME);
  assert.equal(m.stack, 2);
  g.move('a', 0, HOME);
  assert.equal(g.pieces.a.filter((p) => p.pos === 2).length, 2, '둘이 함께 2번 칸');
  assert.equal(g.ready('a', 'quickstart'), false);
  assert.equal(g.legalMoves().find((x) => x.from === HOME).stack, 1, '쉬는 중엔 하나씩');
  // 대기 말이 하나뿐이면 혼자 나감
  const h = augGame('quickstart');
  for (const p of h.pieces.a.slice(1)) Object.assign(p, piece(9, [9]));
  give(h, 2);
  assert.equal(h.legalMoves().find((x) => x.from === HOME).stack, 1);
});

test('승부수: 앞면이면 한 단계 오르고 한 번 더, 뒷면이면 한 단계 내림(도는 그대로)', () => {
  const g = augGame('gamble');
  g.aug.a[0].charges = 1;
  give(g, 3);
  g.rng = () => 0.1; // 앞면
  g.useAbility('a', 'gamble');
  assert.deepEqual(g.pending, [4]);
  assert.equal(g.bonus, 1, '앞면: 한 번 더');
  assert.equal(g.aug.a[0].charges, 0);
  const h = augGame('gamble');
  h.aug.a[0].charges = 1;
  give(h, 3);
  h.rng = () => 0.9; // 뒷면
  h.useAbility('a', 'gamble');
  assert.deepEqual(h.pending, [2]);
  assert.equal(h.bonus, 0, '뒷면: 보너스 없음');
  const k = augGame('gamble');
  k.aug.a[0].charges = 1;
  give(k, 1);
  k.rng = () => 0.9;
  k.useAbility('a', 'gamble');
  assert.deepEqual(k.pending, [1], '도는 내려가지 않음');
  assert.equal(augGame('gamble').canUse('a', 'gamble'), false, '충전 전엔 못 씀');
});

test('지름길 달인: 판당 2번만 꺾음', () => {
  const g = augGame('shortcut');
  for (let n = 0; n < 2; n++) {
    g.pieces.a[0] = piece(4, [1, 2, 3, 4]);
    give(g, 3);
    assert.deepEqual(g.legalMoves().find((m) => m.from === 4).path, [5, 20, 21]);
    g.move('a', 0, 4);
    g.turn = 0; // 다시 a 차례
  }
  g.pieces.a[0] = piece(4, [1, 2, 3, 4]);
  give(g, 3);
  assert.deepEqual(g.legalMoves().find((m) => m.from === 4).path, [5, 6, 7], '세 번째부터는 직진');
});

test('함정 면역: 부술 때 한 번 더는 5턴에 한 번', () => {
  const g = augGame('immune');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.tiles = { 6: 'pit', 7: 'pit' };
  give(g, 3);
  g.move('a', 0, 3);
  assert.equal(g.pieces.a[0].pos, 6);
  assert.equal(g.bonus, 0, '첫 부수기: 한 번 더로 던지기 단계 진입');
  assert.equal(g.ready('a', 'immune'), false);
  give(g, 1);
  g.move('a', 0, 6);
  assert.equal(g.pieces.a[0].pos, 7, '함정은 여전히 무시');
  assert.equal(g.phase === 'throw' && g.bonus === 0 && g.current === 'a', false, '쉬는 중엔 추가 던지기 없음');
});

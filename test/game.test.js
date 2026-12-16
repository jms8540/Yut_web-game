'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, simulate, throwSticks, HOME, DONE } = require('../server/game');

const P = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const piece = (pos, trail = pos === HOME ? [] : [pos]) => ({ pos, trail });

/** 원하는 결과만 나오게 강제로 넣는 헬퍼 */
function give(g, ...results) {
  g.pending = results;
  g.phase = 'move';
}

test('출발: 도는 1번, 모는 5번(모서리)', () => {
  assert.equal(simulate(piece(HOME), 1).dest, 1);
  assert.equal(simulate(piece(HOME), 5).dest, 5);
});

test('모서리에서 출발하면 지름길', () => {
  assert.deepEqual(simulate(piece(5), 3).path, [20, 21, 22]);
  assert.deepEqual(simulate(piece(10), 3).path, [25, 26, 22]);
});

test('모서리를 지나가기만 하면 바깥길', () => {
  assert.deepEqual(simulate(piece(4), 3).path, [5, 6, 7]);
});

test('방(22)에 멈췄다 출발하면 참먹이 방향', () => {
  assert.deepEqual(simulate(piece(22, [20, 21, 22]), 3).path, [27, 28, 0]);
});

test('방을 지나가면 들어온 방향 그대로', () => {
  assert.deepEqual(simulate(piece(21, [20, 21]), 3).path, [22, 23, 24]);
  assert.deepEqual(simulate(piece(26, [25, 26]), 3).path, [22, 27, 28]);
});

test('참먹이를 지나면 완주, 정확히 멈추면 판에 남음', () => {
  assert.equal(simulate(piece(18), 2).dest, 0);
  assert.equal(simulate(piece(18), 3).dest, DONE);
  assert.equal(simulate(piece(0, [19, 0]), 1).dest, DONE);
  assert.equal(simulate(piece(28, [27, 28]), 2).dest, DONE);
});

test('빽도는 온 길로 한 칸 뒤로', () => {
  assert.equal(simulate(piece(23, [20, 21, 22, 23]), -1).dest, 22);
  assert.equal(simulate(piece(22, [25, 26, 22]), -1).dest, 26);
  assert.equal(simulate(piece(1, [1]), -1).dest, 0);
  assert.equal(simulate(piece(20, [5, 20]), -1).dest, 5);
});

test('윷가락 결과 분포가 합리적', () => {
  const counts = {};
  for (let i = 0; i < 20000; i++) {
    const r = throwSticks().result;
    counts[r] = (counts[r] || 0) + 1;
  }
  for (const r of [-1, 1, 2, 3, 4, 5]) assert.ok(counts[r] > 0, `결과 ${r} 안 나옴`);
  assert.ok(counts[2] > counts[5] && counts[3] > counts[4]);
});

test('업기: 같은 칸 내 말은 함께 이동', () => {
  const g = new Game(P, 4);
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.pieces.a[1] = piece(3, [1, 2, 3]);
  give(g, 2);
  g.move('a', 0, 3);
  assert.deepEqual(g.pieces.a.map((p) => p.pos), [5, 5, HOME, HOME]);
  assert.equal(g.current, 'b');
});

test('잡기: 상대 말은 집으로, 한 번 더 던짐', () => {
  const g = new Game(P, 4);
  g.pieces.a[0] = piece(2, [1, 2]);
  g.pieces.b[0] = piece(4, [1, 2, 3, 4]);
  g.pieces.b[1] = piece(4, [1, 2, 3, 4]);
  give(g, 2);
  g.move('a', 0, 2);
  assert.deepEqual(g.pieces.b.map((p) => p.pos), [HOME, HOME, HOME, HOME]);
  assert.equal(g.current, 'a');
  assert.equal(g.phase, 'throw');
});

test('판에 말이 없을 때 빽도는 버리고 차례 넘김', () => {
  const g = new Game(P, 4);
  let i = 0;
  g.rng = () => (i++ % 4 === 0 ? 0.1 : 0.9); // 0번=배, 나머지=등 → 빽도
  g.throw('a');
  assert.equal(g.current, 'b');
  assert.equal(g.phase, 'throw');
});

test('윷/모는 한 번 더, 모은 결과를 골라 쓰기', () => {
  const g = new Game(P, 4);
  let seq = [0.9, 0.9, 0.9, 0.9, /* 모 */ 0.1, 0.1, 0.9, 0.9 /* 개 */];
  let i = 0;
  g.rng = () => seq[i++];
  g.throw('a');
  assert.equal(g.phase, 'throw');
  g.throw('a');
  assert.equal(g.phase, 'move');
  assert.deepEqual(g.pending, [5, 2]);
  g.move('a', 1, HOME); // 개 먼저
  assert.equal(g.pieces.a[0].pos, 2);
  g.move('a', 0, 2); // 모
  assert.equal(g.pieces.a[0].pos, 7);
  assert.equal(g.current, 'b');
});

test('모든 말 완주 시 승리', () => {
  const g = new Game(P, 2);
  g.pieces.a[0] = piece(DONE, []);
  g.pieces.a[1] = piece(19, [19]);
  give(g, 2);
  g.move('a', 0, 19);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'a');
});

test('다른 사람 차례에는 행동 불가', () => {
  const g = new Game(P, 4);
  assert.throws(() => g.throw('b'));
});

test('자동 진행으로 게임이 끝까지 돈다', () => {
  for (let k = 0; k < 50; k++) {
    const g = new Game([...P, { id: 'c', name: 'C' }], 4);
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 5000) g.autoStep();
    assert.equal(g.phase, 'over');
  }
});

// ---------- 팀전 ----------
const TEAM = [
  { id: 'a1', name: 'A1', side: 'team0' },
  { id: 'b1', name: 'B1', side: 'team1' },
  { id: 'a2', name: 'A2', side: 'team0' },
  { id: 'b2', name: 'B2', side: 'team1' },
];
const teamGame = (n = 4) => new Game(TEAM, n, { sideNames: { team0: '홍팀', team1: '청팀' } });

test('팀전: 편마다 말 한 벌, 차례는 번갈아', () => {
  const g = teamGame();
  assert.deepEqual(Object.keys(g.pieces), ['team0', 'team1']);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(g.current);
    g.nextTurn();
  }
  assert.deepEqual(seen, ['a1', 'b1', 'a2', 'b2']);
});

test('팀전: 팀원이 놓은 말을 내가 옮기고, 팀원 말과 업힌다', () => {
  const g = teamGame();
  g.turn = 2; // a2 차례
  g.pieces.team0[0] = piece(3, [1, 2, 3]); // a1이 놓아둔 말
  g.pieces.team0[1] = piece(5, [1, 2, 3, 4, 5]);
  give(g, 2);
  const m = g.legalMoves().find((x) => x.from === 3);
  assert.ok(m.joins);
  g.move('a2', 0, 3);
  assert.deepEqual(g.pieces.team0.slice(0, 2).map((p) => p.pos), [5, 5]);
});

test('팀전: 상대 팀 말만 잡고, 상대 팀원은 내 팀 말을 못 움직임', () => {
  const g = teamGame();
  g.pieces.team0[0] = piece(2, [1, 2]);
  g.pieces.team1[0] = piece(4, [1, 2, 3, 4]);
  give(g, 2);
  assert.throws(() => g.move('a2', 0, 2), /차례/);
  g.move('a1', 0, 2);
  assert.equal(g.pieces.team1[0].pos, HOME);
  assert.equal(g.current, 'a1');
  assert.equal(g.phase, 'throw');
});

test('팀전: 편의 말이 모두 나면 팀원 둘 다 승리', () => {
  const g = teamGame(2);
  g.pieces.team0[0] = piece(DONE, []);
  g.pieces.team0[1] = piece(19, [19]);
  give(g, 2);
  g.move('a1', 0, 19);
  assert.equal(g.winner, 'team0');
  assert.deepEqual(g.winners, ['a1', 'a2']);
  assert.match(g.log.at(-1).text, /홍팀 승리/);
});

test('팀전: 자동 진행으로 끝까지 돈다', () => {
  for (let k = 0; k < 30; k++) {
    const g = teamGame();
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 5000) g.autoStep();
    assert.equal(g.phase, 'over');
  }
});

// ---------- 꼴등 정하기 ----------
const THREE = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
const finishOne = (g, pid) => {
  // pid의 말을 하나만 남기고 완주시킨 뒤, 마지막 말을 완주
  const side = g.sideOf[pid];
  g.turn = g.order.indexOf(pid);
  g.pieces[side].forEach((p, i) => Object.assign(p, i === 0 ? piece(19, [19]) : piece(DONE, [])));
  give(g, 2);
  g.move(pid, 0, 19);
};

test('기본: 1등이 나오면 바로 끝', () => {
  const g = new Game(THREE, 2);
  finishOne(g, 'a');
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.ranking, ['a']);
  assert.equal(g.loser, null);
});

test('꼴등 정하기: 1등 뒤에도 계속, 완주한 사람은 차례에서 빠짐', () => {
  const g = new Game(THREE, 2, { untilLast: true });
  finishOne(g, 'a');
  assert.equal(g.phase, 'throw', '계속 진행');
  assert.equal(g.winner, 'a');
  assert.equal(g.current, 'b');
  g.nextTurn();
  assert.equal(g.current, 'c');
  g.nextTurn();
  assert.equal(g.current, 'b', 'a는 건너뜀');
  finishOne(g, 'b');
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.ranking, ['a', 'b', 'c']);
  assert.equal(g.loser, 'c');
  assert.match(g.log.at(-1).text, /C 님 꼴등/);
});

test('꼴등 정하기: 2명이면 1등과 동시에 꼴등 확정', () => {
  const g = new Game(P, 2, { untilLast: true });
  finishOne(g, 'b');
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.ranking, ['b', 'a']);
  assert.equal(g.loser, 'a');
});

test('꼴등 정하기: 자동 진행으로 4명 모두 순위가 매겨짐 (증강전 포함)', () => {
  const FOUR = [...THREE, { id: 'd', name: 'D' }];
  for (let k = 0; k < 60; k++) {
    const g = new Game(FOUR, 4, { untilLast: true, augments: k % 2 === 1 });
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 15000) g.autoStep();
    assert.equal(g.phase, 'over');
    assert.equal(g.ranking.length, 4);
    assert.equal(new Set(g.ranking).size, 4);
    assert.equal(g.loser, g.ranking[3]);
  }
});

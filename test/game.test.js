'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, simulate, throwSticks, HOME, DONE } = require('../server/game');
const { AUGMENTS } = require('../server/augments');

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

// ---------- 증강 여러 장 ----------
const { DRAFT_TURNS, EXTRA_THROW, MAX_EXTRA } = require('../server/augments');

/** 첫 선택을 끝내고 첫 차례가 시작된 증강전 게임 */
function augGame(rng) {
  const g = new Game(P, 4, { augments: true, rng });
  while (g.phase === 'draft') g.autoStep();
  return g;
}

test('증강: 시작에 1장, 내 8·16번째 차례에 3장 중 1장씩 — 총 3장', () => {
  const g = augGame();
  const me = g.current;
  assert.equal(g.aug[me].length, 1);
  for (const [i, turn] of DRAFT_TURNS.entries()) {
    g.turnsOf[me] = turn - 1;
    g.startTurn();
    assert.equal(g.phase, 'draft');
    assert.deepEqual(g.drafters, [me], '고르는 사람은 나 혼자');
    assert.equal(g.offers[me].length, 3);
    g.pick(me, g.offers[me][0]);
    assert.equal(g.phase, 'throw');
    assert.equal(g.aug[me].length, 2 + i);
  }
  g.turnsOf[me] = 23;
  g.startTurn();
  assert.equal(g.phase, 'throw', '3장을 다 골랐으면 더 이상 안 열림');
  assert.equal(g.aug[me].length, 3);
});

test('증강: 후보에 이미 가진 증강·시작 전용 증강은 나오지 않음', () => {
  for (let k = 0; k < 40; k++) {
    const g = augGame();
    const me = g.current;
    g.turnsOf[me] = DRAFT_TURNS[0] - 1;
    g.startTurn();
    const owned = g.aug[me].map((a) => a.id);
    for (const id of g.offers[me]) {
      assert.ok(!owned.includes(id), '중복 후보');
      assert.notEqual(id, 'headstart');
    }
  }
});

test('증강: 한 번 더 던지기 계열은 최대 2장까지만 후보에 나옴', () => {
  const mk = (id) => ({ id, charges: 0, turns: 0, revenge: false });
  for (let k = 0; k < 40; k++) {
    const g = augGame();
    const me = g.current;
    g.aug[me] = [mk('doublethrow'), mk('finisher')];
    assert.equal(MAX_EXTRA, 2);
    g.turnsOf[me] = DRAFT_TURNS[0] - 1;
    g.startTurn();
    for (const id of g.offers[me]) assert.ok(!EXTRA_THROW.has(id), `${id} 은(는) 3번째 추가 던지기 증강`);
  }
});

test('증강: 능동 증강이 여러 개면 id로 골라 쓰고 다른 것은 그대로 남음', () => {
  const g = augGame();
  const me = g.current;
  g.aug[me] = [
    { id: 'reroll', charges: 1, turns: 0, revenge: false },
    { id: 'jinx', charges: 1, turns: 0, revenge: false },
  ];
  g.phase = 'throw';
  assert.ok(g.canUse(me, 'jinx'));
  assert.ok(!g.canUse(me, 'reroll'), '던진 결과가 없으면 다시 던지기는 못 씀');
  g.useAbility(me, 'jinx', null);
  assert.equal(g.augOf(me, 'jinx').charges, 0);
  assert.equal(g.augOf(me, 'reroll').charges, 1);
  assert.ok(g.jinxed.size === 1);
});

test('증강: 같은 효과 두 개(이동 보정)가 함께 적용됨', () => {
  const g = augGame();
  const me = g.current;
  g.aug[me] = [
    { id: 'sprint', charges: 0, turns: 0, revenge: false },
    { id: 'porter', charges: 0, turns: 0, revenge: false },
  ];
  assert.equal(g.stepsFor(me, 3, false, 2), 5, '걸 3 + 질주 1 + 짐꾼 1');
  assert.equal(g.stepsFor(me, 3, false, 1), 4);
});

test('증강: 자동 진행으로 끝까지 가도 증강은 3장을 넘지 않고 중복 없음', () => {
  for (let k = 0; k < 40; k++) {
    const g = new Game(P, 4, { augments: true });
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 15000) {
      g.autoStep();
      for (const id of g.order) {
        const ids = g.aug[id].map((a) => a.id);
        assert.ok(ids.length <= 1 + DRAFT_TURNS.length);
        assert.equal(new Set(ids).size, ids.length);
        assert.ok(ids.filter((x) => EXTRA_THROW.has(x)).length <= MAX_EXTRA, '추가 던지기 계열 초과');
      }
    }
    assert.equal(g.phase, 'over');
  }
});

test('개인전 6명: 기본·증강전·꼴등 정하기 모두 끝까지 진행되고 증강 후보가 겹치지 않음', () => {
  const SIX = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, name: id.toUpperCase() }));
  const g0 = new Game(SIX, 4, { augments: true });
  const offers = Object.values(g0.offers).flat();
  assert.equal(offers.length, 18);
  assert.equal(new Set(offers).size, 18, '6명이어도 첫 후보 18장이 서로 다름');
  for (const opts of [{}, { augments: true }, { untilLast: true }, { augments: true, untilLast: true }]) {
    for (let k = 0; k < 15; k++) {
      const g = new Game(SIX, 4, opts);
      let steps = 0;
      while (g.phase !== 'over' && steps++ < 30000) g.autoStep();
      assert.equal(g.phase, 'over', `${JSON.stringify(opts)} ${k}번째 판이 끝나지 않음`);
      if (opts.untilLast) assert.equal(new Set(g.ranking).size, 6);
    }
  }
});

test('팀전 2:2:2: 세 팀이 번갈아 진행되고 증강전·꼴등 정하기까지 끝남', () => {
  const sideOf = ['t0', 't1', 't2'];
  const players = [];
  for (let i = 0; i < 2; i++) sideOf.forEach((s, ti) => players.push({ id: `p${ti}${i}`, name: `P${ti}${i}`, side: s }));
  const g0 = new Game(players, 4, {});
  assert.deepEqual(g0.sides, ['t0', 't1', 't2']);
  assert.deepEqual(g0.order.slice(0, 4), ['p00', 'p10', 'p20', 'p01']);
  for (const opts of [{}, { augments: true }, { augments: true, untilLast: true }]) {
    for (let k = 0; k < 15; k++) {
      const g = new Game(players, 4, opts);
      let steps = 0;
      while (g.phase !== 'over' && steps++ < 30000) g.autoStep();
      assert.equal(g.phase, 'over', `${JSON.stringify(opts)} ${k}번째 판이 끝나지 않음`);
      if (opts.untilLast) assert.equal(new Set(g.ranking).size, 3);
    }
  }
});

test('팀전 2:2:2 인원 부족(2:1:1·1:1:1): 팀끼리 번갈아 돌고 혼자인 팀은 같은 사람이 매번 던짐', () => {
  // 2:1:1 → 홍1 청 녹 홍2 청 녹 (lineup이 만드는 순서)
  const players = [
    { id: 'r1', name: 'R1', side: 't0' }, { id: 'b', name: 'B', side: 't1' }, { id: 'g', name: 'G', side: 't2' },
    { id: 'r2', name: 'R2', side: 't0' }, { id: 'b', name: 'B', side: 't1' }, { id: 'g', name: 'G', side: 't2' },
  ];
  const g0 = new Game(players, 4, { teamMode: true });
  assert.deepEqual(g0.order, ['r1', 'b', 'g', 'r2']);
  assert.deepEqual(g0.sides, ['t0', 't1', 't2']);
  assert.equal(g0.toJSON().teamMode, true);
  const seen = [];
  for (let i = 0; i < 6; i++) {
    seen.push(g0.current);
    g0.nextTurn();
  }
  assert.deepEqual(seen, ['r1', 'b', 'g', 'r2', 'b', 'g']);

  const solo3 = [{ id: 'x', name: 'X', side: 't0' }, { id: 'y', name: 'Y', side: 't1' }, { id: 'z', name: 'Z', side: 't2' }];
  for (const [ps, opts] of [[players, {}], [players, { augments: true, untilLast: true }], [solo3, { augments: true }], [solo3, { untilLast: true }]]) {
    for (let k = 0; k < 10; k++) {
      const g = new Game(ps, 4, { ...opts, teamMode: true });
      let steps = 0;
      while (g.phase !== 'over' && steps++ < 30000) g.autoStep();
      assert.equal(g.phase, 'over');
      if (opts.untilLast) assert.equal(new Set(g.ranking).size, 3);
    }
  }
});

test('나가기(개인전): 그 사람 말은 판에서 사라지고 차례에서 빠짐', () => {
  const g = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 4, {});
  g.pieces.b[0] = piece(3);
  g.nextTurn(); // b 차례
  assert.equal(g.current, 'b');
  g.removePlayer('b');
  assert.deepEqual(g.pieces.b, []);
  assert.deepEqual(g.forfeited, ['b']);
  assert.equal(g.current, 'c');
  assert.equal(g.phase, 'throw');
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(g.current);
    g.nextTurn();
  }
  assert.deepEqual(seen, ['c', 'a', 'c', 'a']);
  assert.equal(g.toJSON().forfeited[0], 'b');
});

test('나가기(개인전 2명): 남은 사람이 바로 승리', () => {
  const g = new Game(P, 4, {});
  g.removePlayer('b');
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'a');
  assert.deepEqual(g.winners, ['a']);
});

test('나가기(꼴등 정하기): 나간 사람이 꼴등, 늦게 나간 사람이 더 위', () => {
  const ps = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase() }));
  const g = new Game(ps, 2, { untilLast: true });
  g.removePlayer('b');
  g.removePlayer('d');
  assert.equal(g.phase, 'throw');
  let steps = 0;
  while (g.phase !== 'over' && steps++ < 20000) g.autoStep();
  assert.equal(g.phase, 'over');
  assert.equal(g.ranking.length, 4);
  assert.deepEqual(g.ranking.slice(2), ['d', 'b']);
  assert.equal(g.loser, 'b');
  assert.ok(['a', 'c'].includes(g.winner));
});

test('나가기(팀전): 팀원이 남으면 팀 차례를 모두 맡고, 팀이 다 나가면 기권', () => {
  const ps = [
    { id: 'r1', name: 'R1', side: 't0' }, { id: 'b1', name: 'B1', side: 't1' },
    { id: 'r2', name: 'R2', side: 't0' }, { id: 'b2', name: 'B2', side: 't1' },
  ];
  const g = new Game(ps, 4, { teamMode: true, sideNames: { t0: '홍팀', t1: '청팀' } });
  g.pieces.t0[0] = piece(4);
  g.removePlayer('r1');
  assert.equal(g.current, 'r2'); // r1 차례를 r2가 이어받음
  assert.equal(g.pieces.t0[0].pos, 4); // 팀 말은 그대로
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(g.current);
    g.nextTurn();
  }
  assert.deepEqual(seen, ['r2', 'b1', 'r2', 'b2']);
  g.removePlayer('r2');
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 't1');
  assert.deepEqual(g.winners.sort(), ['b1', 'b2']);
});

test('나가기(증강전): 첫 증강 고르는 중에 나가도 판이 시작되고, 아무 때나 나가도 끝까지 진행됨', () => {
  const ps = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  const g = new Game(ps, 4, { augments: true });
  g.pick('a', g.offers.a[0]);
  g.pick('b', g.offers.b[0]);
  g.removePlayer('c'); // 마지막으로 고르던 사람이 나감
  assert.equal(g.phase, 'throw');
  assert.equal(g.initialDraft, false);
  assert.ok(['a', 'b'].includes(g.current));

  for (const opts of [{}, { augments: true }, { augments: true, untilLast: true }]) {
    for (let k = 0; k < 20; k++) {
      const ids = ['p1', 'p2', 'p3', 'p4'];
      const r = new Game(ids.map((id) => ({ id, name: id })), 4, opts);
      const leaveAt = new Map(ids.slice(0, 2).map((id) => [Math.floor(Math.random() * 200), id]));
      let steps = 0;
      while (r.phase !== 'over' && steps < 30000) {
        if (leaveAt.has(steps)) r.removePlayer(leaveAt.get(steps));
        r.autoStep();
        steps++;
      }
      assert.equal(r.phase, 'over', `${JSON.stringify(opts)} 끝나지 않음`);
      if (opts.untilLast) assert.equal(new Set(r.ranking).size, 4 - 0);
    }
  }
});

/** 증강 없이(능력 영향 없이) 칸 효과만 시험하는 증강전 판 */
function plainAugGame() {
  const g = new Game(P, 4, { augments: true });
  g.pick('a', g.offers.a[0]);
  g.pick('b', g.offers.b[0]);
  g.aug.a = [];
  g.aug.b = [];
  g.tiles = {};
  g.trapBy = {};
  g.trapAge = {};
  g.pieces.a.forEach((p) => Object.assign(p, piece(HOME)));
  g.pieces.b.forEach((p) => Object.assign(p, piece(HOME)));
  g.turn = g.rotation.indexOf('b');
  return g;
}

test('함정술사: 놓은 함정은 한 번 밟히면 사라지고 다시 깔리지 않음', () => {
  const g = plainAugGame();
  g.addTrap(3, 'pit', 'a');
  give(g, 3); // 걸: 출발 → 3번 칸
  g.move('b', 0, HOME);
  assert.equal(g.lastMove.tile?.type, 'pit');
  assert.deepEqual(g.tiles, {}, '밟힌 함정이 다른 칸에 다시 생기면 안 됨');
  assert.deepEqual(g.trapBy, {});
});

test('기본 칸은 밟히면 다른 칸으로 옮겨 감 (개수 유지)', () => {
  const g = plainAugGame();
  g.tiles = { 2: 'sticky' };
  give(g, 2); // 개: 출발 → 2번 칸
  g.move('b', 0, HOME);
  assert.equal(Object.keys(g.tiles).length, 1);
  assert.equal(g.tiles[2], undefined);
});

test('함정술사: 편마다 판 위에 최대 4개, 넘치면 오래된 것부터 사라짐', () => {
  const g = plainAugGame();
  for (const n of [2, 3, 4, 6, 7]) g.addTrap(n, 'pit', 'a');
  g.addTrap(8, 'sticky', 'b');
  const mine = Object.keys(g.trapBy).filter((n) => g.trapBy[n] === 'a').map(Number).sort((x, y) => x - y);
  assert.deepEqual(mine, [3, 4, 6, 7]);
  assert.equal(g.tiles[2], undefined, '가장 오래된 함정은 사라짐');
  assert.equal(g.trapBy[8], 'b', '다른 편 함정은 그대로');
});

test('함정술사: 오래 끌어도 판이 함정으로 차지 않음 (기본 5칸 + 편마다 4칸 이하)', () => {
  const ids = ['a', 'b', 'c'];
  for (let k = 0; k < 150; k++) {
    const g = new Game(ids.map((id) => ({ id, name: id })), 4, { augments: true });
    for (const pid of ids) g.pick(pid, g.offers[pid][0]);
    g.aug[ids[k % 3]][0] = { id: 'trapper', charges: 0, turns: 0, revenge: false }; // 한 명은 반드시 함정술사
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 30000) {
      g.autoStep();
      const trapSides = new Set(Object.values(g.trapBy));
      for (const s of trapSides) assert.ok(Object.values(g.trapBy).filter((x) => x === s).length <= 4);
      const base = Object.keys(g.tiles).filter((n) => !g.supplyBy[n]).length; // 보급 칸은 따로 사라지므로 뺀다
      assert.ok(base <= 5 + 4 * trapSides.size, `칸 ${base}개`);
    }
    assert.equal(g.phase, 'over');
  }
});

// ---------- 새 증강 6종 ----------
const giveAug = (g, pid, id, extra = {}) => g.aug[pid].push({ id, charges: 0, turns: 0, revenge: false, ...extra });

test('반사: 훼방·빙결·번개를 막고 쓴 사람에게 되돌림, 6턴 쉼', () => {
  // 훼방
  let g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'jinx', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.useAbility('a', 'jinx');
  assert.ok(g.jinxed.has('a') && !g.jinxed.has('b'), '훼방이 a에게 되돌아감');
  assert.equal(g.augOf('b', 'reflect').lastFired, 0, '반사 발동 후 쉼');
  // 쉬는 동안엔 반사 안 됨
  g.augOf('a', 'jinx').charges = 1;
  g.jinxed.clear();
  g.useAbility('a', 'jinx');
  assert.ok(g.jinxed.has('b'));
  // 번개
  g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'lightning', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.b[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.useAbility('a', 'lightning');
  assert.equal(g.pieces.b[0].pos, 9, '내 말은 무사');
  assert.equal(g.pieces.a[0].pos, HOME, '쓴 사람 말이 처음으로');
  // 빙결
  g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'freeze', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.b[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.useAbility('a', 'freeze');
  assert.equal(g.pieces.b[0].stuck ?? 0, 0);
  assert.equal(g.pieces.a[0].stuck, 2, '쓴 사람 말이 다음 차례까지 얼어붙음');
});

test('반사: 돌풍·함정술사도 되돌림', () => {
  let g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'gust', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(3, [1, 2, 3]);
  g.pieces.b[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.useAbility('a', 'gust');
  assert.equal(g.pieces.b[0].pos, 9);
  assert.equal(g.pieces.a[0].pos, 1, '쓴 사람 말이 2칸 뒤로');
  g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'trapper', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.b[0] = piece(12, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  g.useAbility('a', 'trapper');
  const traps = Object.keys(g.trapBy).map(Number);
  assert.equal(traps.length, 2, '두 배: 구덩이 2개');
  for (const t of traps) {
    assert.ok([8, 9, 10].includes(t), '쓴 사람 말 앞에 구덩이');
    assert.equal(g.trapBy[t], 'b', '반사한 편 것이라 b는 안 걸림');
  }
});

test('반사(두 배): 훼방 두 번, 빙결 두 묶음, 돌풍 4칸', () => {
  // 훼방: 쓴 사람의 다음 두 번 던지기가 줄어듦
  let g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'jinx', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.useAbility('a', 'jinx');
  g.phase = 'throw';
  g.throw('a', 3);
  assert.equal(g.pending.at(-1), 1, '첫 번째 줄어듦');
  g.phase = 'throw';
  g.throw('a', 3);
  assert.equal(g.pending.at(-1), 1, '두 번째도 줄어듦');
  g.phase = 'throw';
  g.throw('a', 3);
  assert.equal(g.pending.at(-1), 3, '세 번째는 그대로');
  // 빙결: 쓴 편 말 두 묶음이 얼어붙음
  g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'freeze', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.a[1] = piece(3, [1, 2, 3]);
  g.pieces.b[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.useAbility('a', 'freeze');
  assert.equal(g.pieces.a[0].stuck, 2);
  assert.equal(g.pieces.a[1].stuck, 2);
  // 돌풍: 쓴 편 말이 4칸 뒤로
  g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'gust', { charges: 1 });
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.b[0] = piece(12, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  g.useAbility('a', 'gust');
  assert.equal(g.pieces.a[0].pos, 3, '7 → 3 (4칸 뒤로)');
});

test('반사: 상대가 깐 함정을 밟으면 무시하고 깐 편에게 두 배로', () => {
  // 구덩이: 내 말은 그 칸에 그대로, 깐 편 말이 4칸 뒤로
  let g = plainAugGame();
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.addTrap(3, 'pit', 'a');
  give(g, 3);
  g.move('b', 0, HOME);
  assert.equal(g.pieces.b[0].pos, 3, '함정 무시');
  assert.ok(g.lastMove.tile.reflected);
  assert.equal(g.pieces.a[0].pos, 5, '깐 편 말 9 → 5');
  assert.deepEqual(g.trapBy, {}, '함정은 사라짐');
  assert.equal(g.augOf('b', 'reflect').lastFired, 0, '반사 쉼 시작');
  // 끈끈이: 깐 편 말이 두 차례 묶임
  g = plainAugGame();
  giveAug(g, 'b', 'reflect');
  g.pieces.a[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.addTrap(3, 'sticky', 'a');
  give(g, 3);
  g.move('b', 0, HOME);
  assert.equal(g.pieces.b[0].stuck ?? 0, 0, '내 말은 안 묶임');
  assert.equal(g.pieces.a[0].stuck, 2);
  // 기본 함정(아무도 안 깐 것)은 반사 안 됨
  g = plainAugGame();
  giveAug(g, 'b', 'reflect');
  g.tiles[3] = 'pit';
  give(g, 3);
  g.move('b', 0, HOME);
  assert.equal(g.pieces.b[0].pos, 1, '기본 구덩이엔 그대로 빠짐');
  assert.ok(g.ready('b', 'reflect'), '반사는 아껴 둠');
});

test('역전의 발판: 앞선 편이 있을 때만 걸·윷·모 +2', () => {
  const g = plainAugGame();
  giveAug(g, 'b', 'underdog');
  // 처음엔 동점 → 효과 없음
  give(g, 3);
  assert.equal(g.legalMoves().find((m) => m.from === HOME).dest, 3);
  g.pieces.a[0] = piece(8, [1, 2, 3, 4, 5, 6, 7, 8]); // a가 앞섬 → b가 꼴찌
  assert.equal(g.isBehind('b'), true);
  assert.equal(g.legalMoves().find((m) => m.from === HOME).dest, 5, '걸이 5칸');
  give(g, 2);
  assert.equal(g.legalMoves().find((m) => m.from === HOME).dest, 2, '개는 그대로');
  give(g, 1);
  assert.equal(g.legalMoves().find((m) => m.from === HOME).dest, 1, '도는 그대로');
  give(g, 3);
  g.pieces.b[1] = piece(12, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // b가 앞서면 쉼
  assert.equal(g.isBehind('b'), false);
  assert.equal(g.legalMoves().find((m) => m.from === HOME).dest, 3);
  g.pieces.b[1] = piece(HOME);
  assert.equal(g.toJSON().aug.b.find((x) => x.id === 'underdog').active, true);
});

test('적금: 넣고 내 차례마다 한 단계씩 불어나며(최대 모), 넣은 차례엔 못 꺼내고 나중에 꺼내 씀', () => {
  const g = plainAugGame();
  giveAug(g, 'b', 'savings');
  give(g, 1, 3); // 도·걸
  assert.equal(g.canUse('b', 'savings'), true);
  g.useAbility('b', 'savings', 0); // 도를 넣음 → 바로 개
  const s = g.augOf('b', 'savings');
  assert.equal(s.bank, 2);
  assert.deepEqual(g.pending, [3]);
  assert.equal(g.canUse('b', 'savings'), false, '넣은 차례에는 못 꺼냄');
  // 내 차례 한 번 → 걸로 불어남
  g.turn = g.rotation.indexOf('b');
  g.startTurn();
  assert.equal(s.bank, 3);
  for (let i = 0; i < 6; i++) {
    g.turn = g.rotation.indexOf('b');
    g.startTurn();
  }
  assert.equal(s.bank, 5, '최대 모');
  give(g, 2);
  g.useAbility('b', 'savings', 'out');
  assert.deepEqual(g.pending, [2, 5]);
  assert.equal(g.phase, 'move', '꺼낸 모로 한 번 더 던지지는 않음');
  assert.equal(s.bank, null);
  assert.equal(g.augOf('b', 'savings').charges, 0, '약탈 대상(충전)이 아님');
});

test('바리케이드: 상대 말은 벽을 넘지 못하고 멈추며, 세운 편 다음 차례에 사라짐', () => {
  const g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'barricade', { charges: 1 });
  g.pieces.a[0] = piece(6, [1, 2, 3, 4, 5, 6]);
  g.pieces.b[0] = piece(3, [1, 2, 3]);
  assert.equal(g.barricadeCandidates()[0].node, 5);
  assert.ok(g.barricadeCandidates()[0].threat > 0, 'b가 3칸 뒤에서 노림');
  g.useAbility('a', 'barricade');
  assert.deepEqual(g.toJSON().walls, { 5: { side: 'a' } });
  // b 차례: 걸이면 3→6 잡기였지만 벽(5)에 막힘
  g.turn = g.rotation.indexOf('b');
  give(g, 3);
  const m = g.legalMoves().find((x) => x.from === 3);
  assert.equal(m.dest, 5);
  assert.equal(m.captures, 0);
  g.move('b', 0, 3);
  assert.equal(g.pieces.a[0].pos, 6, '잡히지 않음');
  assert.equal(g.pieces.b[0].pos, 5);
  // 세운 편(a) 차례가 오면 벽이 사라짐
  g.turn = g.rotation.indexOf('a');
  g.startTurn();
  assert.deepEqual(g.walls, {});
});

test('보급: 내 말 앞에 나만 밟는 순풍 칸, 상대는 그냥 지나가고 3턴 뒤 사라짐', () => {
  const g = plainAugGame();
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'supply', { charges: 1 });
  g.turnsOf.a = 4;
  g.pieces.a[0] = piece(6, [1, 2, 3, 4, 5, 6]);
  for (const p of g.pieces.a.slice(1)) Object.assign(p, { pos: DONE, trail: [] }); // 대기 말 없음 → 6번 말 앞만 후보
  g.pieces.b[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]); // 앞칸 막기
  g.pieces.b[1] = piece(HOME);
  g.rng = () => 0.1; // 순풍 칸이 나오게
  g.useAbility('a', 'supply');
  const nodes = Object.keys(g.supplyBy).map(Number);
  assert.equal(nodes.length, 1);
  const node = nodes[0];
  assert.equal(g.tiles[node], 'wind');
  assert.equal(g.tileFor(node, 'b'), null, '상대에게는 빈칸');
  assert.equal(g.tileFor(node, 'a'), 'wind');
  // a가 밟으면 순풍을 타고, 칸은 다시 깔리지 않고 사라짐
  give(g, node - 6);
  g.move('a', 0, 6);
  assert.equal(g.pieces.a[0].pos, node + 2);
  assert.equal(g.tiles[node], undefined);
  assert.equal(Object.keys(g.tiles).length, 0);
  // 기한: 3턴 지나면 사라짐
  g.augOf('a', 'supply').charges = 1;
  g.turn = g.rotation.indexOf('a');
  g.phase = 'throw';
  g.useAbility('a', 'supply');
  assert.equal(Object.keys(g.supplyBy).length, 1);
  for (let i = 0; i < 3; i++) {
    g.turn = g.rotation.indexOf('a');
    g.startTurn();
  }
  assert.equal(Object.keys(g.supplyBy).length, 0);
  assert.equal(Object.keys(g.tiles).length, 0);
});

test('끈질김: 잡히면 처음 대신 3칸 뒤로, 2턴 쉼 / 뒤가 막히면 더 뒤로', () => {
  const g = plainAugGame();
  giveAug(g, 'a', 'tenacity');
  g.pieces.a[0] = piece(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  g.pieces.b[0] = piece(7, [1, 2, 3, 4, 5, 6, 7]);
  g.pieces.b[1] = piece(6, [1, 2, 3, 4, 5, 6]); // 3칸 뒤(6)에 상대 말 → 5로
  give(g, 2);
  g.move('b', 0, 7);
  assert.equal(g.pieces.a[0].pos, 5);
  assert.deepEqual(g.pieces.a[0].trail, [1, 2, 3, 4, 5]);
  assert.equal(g.pieces.b[0].pos, 9);
  assert.equal(g.phase, 'throw', '잡았으니 한 번 더');
  // 쉬는 중에는 처음으로
  g.pieces.a[1] = piece(11, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  give(g, 2);
  g.move('b', 0, 9);
  assert.equal(g.pieces.a[1].pos, HOME);
});

test('새 증강이 섞인 증강전도 끝까지 진행됨 (개인전 3명·팀전)', () => {
  const NEW = ['reflect', 'underdog', 'savings', 'barricade', 'supply', 'tenacity'];
  for (let k = 0; k < 120; k++) {
    const team = k % 2 === 1;
    const ps = team
      ? [{ id: 'r1', name: 'R1', side: 't0' }, { id: 'b1', name: 'B1', side: 't1' }, { id: 'r2', name: 'R2', side: 't0' }, { id: 'b2', name: 'B2', side: 't1' }]
      : ['a', 'b', 'c'].map((id) => ({ id, name: id }));
    const g = new Game(ps, 4, { augments: true, untilLast: k % 3 === 0, teamMode: team });
    for (const p of g.order) g.pick(p, g.offers[p][0]);
    g.order.forEach((p, i) => giveAug(g, p, NEW[(k + i) % NEW.length], { charges: 1 }));
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 30000) g.autoStep();
    assert.equal(g.phase, 'over', `${k}번째 판이 끝나지 않음`);
  }
});

test('번개·빙결·훼방: 상대 편이 하나뿐인 판(1:1)에선 충전이 2턴 늦음, 3인전은 그대로', () => {
  const g = plainAugGame();
  for (const [id, every] of [['lightning', 11], ['freeze', 4], ['jinx', 4]]) assert.equal(g.everyOf(AUGMENTS.find((d) => d.id === id)), every);
  const g3 = new Game(['a', 'b', 'c'].map((id) => ({ id, name: id })), 4, { augments: true });
  for (const [id, every] of [['lightning', 5], ['freeze', 2], ['jinx', 2]]) assert.equal(g3.everyOf(AUGMENTS.find((d) => d.id === id)), every);
  // 실제 충전도 늦게
  g.turn = g.rotation.indexOf('a');
  giveAug(g, 'a', 'freeze');
  for (let i = 0; i < 2; i++) { g.turn = g.rotation.indexOf('a'); g.startTurn(); }
  assert.equal(g.augOf('a', 'freeze').charges, 0);
  for (let i = 0; i < 2; i++) { g.turn = g.rotation.indexOf('a'); g.startTurn(); }
  assert.equal(g.augOf('a', 'freeze').charges, 1);
  assert.equal(g.toJSON().aug.a.find((x) => x.id === 'freeze').every, 4);
});

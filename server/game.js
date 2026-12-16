'use strict';

/*
 * 윷판 노드 번호 (29칸)
 *
 *  10 ─ 9 ─ 8 ─ 7 ─ 6 ─ 5
 *  │ 25               20 │
 *  11   26         21    4
 *  12        22          3
 *  13   23         27    2
 *  │ 24               28 │
 *  15 ─16 ─17 ─18 ─19 ─ 0 (출발/도착, 참먹이)
 *
 *  바깥: 0 → 1 … 4 → 5(모) → 6 … 9 → 10(뒷모) → 11 … 14 → 15(찌모) → 16 … 19 → 0
 *  지름길: 5 → 20 → 21 → 22(방) → 23 → 24 → 15
 *          10 → 25 → 26 → 22(방) → 27 → 28 → 0
 *  - 모서리(5, 10)나 방(22)에서 "출발"하는 이동만 지름길로 꺾는다.
 *  - 방에 멈췄다가 출발하면 참먹이(0) 방향으로 간다.
 *  - 참먹이(0)를 지나치면 완주. 정확히 0에 멈추면 판 위에 남고, 다음 전진 때 완주.
 */

const HOME = -1;
const DONE = 99;

const RESULT_NAMES = { '-1': '빽도', 1: '도', 2: '개', 3: '걸', 4: '윷', 5: '모' };

const BACK_DEFAULT = { 0: 19, 20: 5, 21: 20, 22: 21, 23: 22, 24: 23, 25: 10, 26: 25, 27: 22, 28: 27 };
for (let i = 1; i <= 19; i++) BACK_DEFAULT[i] = i - 1;

function nextNode(cur, prev, firstStep) {
  if (cur === HOME) return 1;
  if (firstStep) {
    if (cur === 5) return 20;
    if (cur === 10) return 25;
    if (cur === 22) return 27;
  }
  if (cur === 0) return DONE;
  if (cur >= 1 && cur <= 18) return cur + 1;
  if (cur === 19) return 0;
  switch (cur) {
    case 20: return 21;
    case 21: return 22;
    case 22: return prev === 26 ? 27 : 23;
    case 23: return 24;
    case 24: return 15;
    case 25: return 26;
    case 26: return 22;
    case 27: return 28;
    case 28: return 0;
  }
  throw new Error(`알 수 없는 칸: ${cur}`);
}

/** 말 하나(또는 업힌 묶음)를 결과 r만큼 움직였을 때 도착지와 새 이동기록 */
function simulate(piece, r) {
  if (r < 0) {
    const trail = piece.trail.slice();
    trail.pop();
    const dest = trail.length ? trail[trail.length - 1] : BACK_DEFAULT[piece.pos];
    if (!trail.length) trail.push(dest);
    return { dest, path: [dest], trail };
  }
  let cur = piece.pos;
  let prev = piece.trail.length >= 2 ? piece.trail[piece.trail.length - 2] : null;
  const path = [];
  for (let i = 0; i < r; i++) {
    const n = nextNode(cur, prev, i === 0);
    path.push(n);
    if (n === DONE) return { dest: DONE, path, trail: [] };
    prev = cur;
    cur = n;
  }
  const base = piece.pos === HOME ? [] : piece.trail;
  return { dest: cur, path, trail: base.concat(path) };
}

/** 윷가락 4개 던지기. true = 배(평평한 면)가 위. 0번 가락에 빽도 표시. */
function throwSticks(rng = Math.random) {
  const sticks = Array.from({ length: 4 }, () => rng() < 0.6);
  const flats = sticks.filter(Boolean).length;
  let result;
  if (flats === 0) result = 5;
  else if (flats === 1) result = sticks[0] ? -1 : 1;
  else result = flats;
  return { sticks, result };
}

class Game {
  /**
   * 말은 "편(side)" 단위로 가진다. 개인전은 사람마다 편 하나, 팀전은 팀원이 한 편의 말을 함께 쓴다.
   * @param {{id:string,name:string,side?:string}[]} players 차례 순서대로
   * @param {number} pieceCount 편당 말 개수
   * @param {{rng?:()=>number, sideNames?:Record<string,string>}} [opts]
   */
  constructor(players, pieceCount = 4, opts = {}) {
    if (typeof opts === 'function') opts = { rng: opts };
    this.order = players.map((p) => p.id);
    this.names = Object.fromEntries(players.map((p) => [p.id, p.name]));
    this.sideOf = Object.fromEntries(players.map((p) => [p.id, p.side ?? p.id]));
    this.sides = [...new Set(this.order.map((id) => this.sideOf[id]))];
    this.sideNames = { ...Object.fromEntries(players.map((p) => [this.sideOf[p.id], `${p.name} 님`])), ...opts.sideNames };
    this.pieceCount = pieceCount;
    this.rng = opts.rng ?? Math.random;
    this.pieces = {};
    for (const side of this.sides) {
      this.pieces[side] = Array.from({ length: pieceCount }, () => ({ pos: HOME, trail: [] }));
    }
    this.turn = 0;
    this.phase = 'throw'; // throw | move | over
    this.pending = [];
    this.lastThrow = null;
    this.lastMove = null;
    this.winner = null; // 이긴 편
    this.winners = []; // 이긴 편의 플레이어들
    this.seq = 0;
    this.log = [];
    this.say(`${this.names[this.current]} 님부터 시작합니다.`);
  }

  get current() {
    return this.order[this.turn];
  }

  /** 현재 차례인 사람의 편 */
  get side() {
    return this.sideOf[this.current];
  }

  say(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 100) this.log.shift();
  }

  legalMoves() {
    if (this.phase !== 'move') return [];
    const side = this.side;
    const mine = this.pieces[side];
    const moves = [];
    this.pending.forEach((r, ri) => {
      const seen = new Set();
      for (const p of mine) {
        if (p.pos === DONE || seen.has(p.pos)) continue;
        if (p.pos === HOME && r < 0) continue;
        seen.add(p.pos);
        const sim = simulate(p, r);
        const stack = p.pos === HOME ? 1 : mine.filter((q) => q.pos === p.pos).length;
        let captures = 0;
        let joins = false;
        if (sim.dest !== DONE) {
          for (const sid of this.sides) {
            const n = this.pieces[sid].filter((q) => q.pos === sim.dest).length;
            if (sid === side) joins = n > 0;
            else captures += n;
          }
        }
        moves.push({ resultIndex: ri, result: r, from: p.pos, dest: sim.dest, path: sim.path, stack, captures, joins });
      }
    });
    return moves;
  }

  throw(pid) {
    if (this.phase !== 'throw') throw new Error('지금은 윷을 던질 수 없습니다.');
    if (pid !== this.current) throw new Error('내 차례가 아닙니다.');
    const t = throwSticks(this.rng);
    this.pending.push(t.result);
    this.lastThrow = { ...t, by: pid, seq: ++this.seq };
    const name = RESULT_NAMES[t.result];
    if (t.result >= 4) {
      this.say(`${this.names[pid]}: ${name}! 한 번 더 던집니다.`);
      return t;
    }
    this.say(`${this.names[pid]}: ${name}`);
    this.phase = 'move';
    this.settle();
    return t;
  }

  move(pid, resultIndex, from) {
    if (this.phase !== 'move') throw new Error('지금은 말을 옮길 수 없습니다.');
    if (pid !== this.current) throw new Error('내 차례가 아닙니다.');
    const m = this.legalMoves().find((x) => x.resultIndex === resultIndex && x.from === from);
    if (!m) throw new Error('그렇게 움직일 수 없습니다.');

    const side = this.side;
    const mine = this.pieces[side];
    const group = from === HOME ? [mine.find((p) => p.pos === HOME)] : mine.filter((p) => p.pos === from);
    const sim = simulate(group[0], m.result);
    for (const p of group) {
      p.pos = sim.dest;
      p.trail = sim.trail.slice();
    }
    this.pending.splice(resultIndex, 1);

    let captured = 0;
    if (sim.dest !== DONE) {
      for (const sid of this.sides) {
        if (sid === side) continue;
        for (const q of this.pieces[sid]) {
          if (q.pos === sim.dest) {
            q.pos = HOME;
            q.trail = [];
            captured++;
          }
        }
      }
    }

    const who = this.names[pid];
    const rname = RESULT_NAMES[m.result];
    const unit = group.length > 1 ? `${group.length}동 업은 말` : '말';
    if (sim.dest === DONE) this.say(`${who}: ${rname}(으)로 ${unit} 완주!`);
    else if (captured) this.say(`${who}: ${rname}(으)로 상대 말 ${captured}개 잡음! 한 번 더 던집니다.`);
    else if (m.joins) this.say(`${who}: ${rname}(으)로 말을 업었습니다.`);
    else this.say(`${who}: ${rname}(으)로 이동`);

    this.lastMove = { by: pid, side, from, dest: sim.dest, path: m.path, count: group.length, captured, seq: ++this.seq };

    if (mine.every((p) => p.pos === DONE)) {
      this.phase = 'over';
      this.winner = side;
      this.winners = this.order.filter((id) => this.sideOf[id] === side);
      this.pending = [];
      this.say(`🎉 ${this.sideNames[side]} 승리!`);
      return;
    }
    if (captured) {
      this.phase = 'throw';
      return;
    }
    this.settle();
  }

  /** 쓸 수 없는 결과(판에 말 없는 빽도)를 버리고, 남은 게 없으면 차례 넘김 */
  settle() {
    if (this.phase !== 'move') return;
    const onBoard = this.pieces[this.side].some((p) => p.pos !== HOME && p.pos !== DONE);
    const before = this.pending.length;
    this.pending = this.pending.filter((r) => r > 0 || onBoard);
    if (this.pending.length < before) this.say('판 위에 말이 없어 빽도는 버립니다.');
    if (!this.pending.length) this.nextTurn();
  }

  nextTurn() {
    this.turn = (this.turn + 1) % this.order.length;
    this.phase = 'throw';
    this.pending = [];
  }

  /** 자동 진행(접속이 끊긴 플레이어 대신). 잡기 > 완주 > 업기 > 가장 멀리. */
  autoStep() {
    if (this.phase === 'throw') return this.throw(this.current);
    if (this.phase !== 'move') return;
    const moves = this.legalMoves();
    const score = (m) => m.captures * 100 + (m.dest === DONE ? 50 : 0) + (m.joins ? 10 : 0) + m.result;
    moves.sort((a, b) => score(b) - score(a));
    const m = moves[0];
    this.move(this.current, m.resultIndex, m.from);
  }

  toJSON() {
    return {
      order: this.order,
      sides: this.sides,
      sideOf: this.sideOf,
      sideNames: this.sideNames,
      pieceCount: this.pieceCount,
      pieces: Object.fromEntries(Object.entries(this.pieces).map(([sid, ps]) => [sid, ps.map((p) => p.pos)])),
      current: this.current,
      side: this.side,
      phase: this.phase,
      pending: this.pending,
      lastThrow: this.lastThrow,
      lastMove: this.lastMove,
      winner: this.winner,
      winners: this.winners,
      legalMoves: this.legalMoves(),
      log: this.log.slice(-40),
    };
  }
}

module.exports = { Game, simulate, throwSticks, nextNode, HOME, DONE, RESULT_NAMES };

'use strict';

const {
  AUGMENTS, AUG_BY_ID, TILES, TILE_SET, DRAFT_TURNS, OFFER_COUNT, EXTRA_THROW, MAX_EXTRA, START_ONLY,
} = require('./augments');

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

const SAFE_NODES = new Set([0, 5, 10, 15, 22]);
const NO_TILE_NODES = new Set([0, 1, 5, 10, 15, 22]);
/** "마음대로"로 고른 결과를 보여 줄 윷가락 모양 (0번 = 빽도 표시 가락) */
const STICKS_FOR = { 1: [false, true, false, false], 2: [false, true, true, false], 3: [false, true, true, true], 4: [true, true, true, true] };

/** shortcut: 지름길 달인 — 모서리(5, 10)를 지나가기만 해도 꺾는다 */
function nextNode(cur, prev, firstStep, shortcut = false) {
  if (cur === HOME) return 1;
  if (firstStep || shortcut) {
    if (cur === 5) return 20;
    if (cur === 10) return 25;
  }
  if (firstStep && cur === 22) return 27;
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

/** 말 하나(또는 업힌 묶음)를 r칸(빽도는 -1) 움직였을 때 도착지와 새 이동기록 */
function simulate(piece, r, opts = {}) {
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
    const n = nextNode(cur, prev, i === 0, opts.shortcut);
    path.push(n);
    if (n === DONE) return { dest: DONE, path, trail: [] };
    prev = cur;
    cur = n;
  }
  const base = piece.pos === HOME ? [] : piece.trail;
  return { dest: cur, path, trail: base.concat(path) };
}

/** 윷가락 4개 던지기. true = 배(평평한 면)가 위. 0번 가락에 빽도 표시. */
function throwSticks(rng = Math.random, pFlat = 0.6) {
  const sticks = Array.from({ length: 4 }, () => rng() < pFlat);
  const flats = sticks.filter(Boolean).length;
  let result;
  if (flats === 0) result = 5;
  else if (flats === 1) result = sticks[0] ? -1 : 1;
  else result = flats;
  return { sticks, result };
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const MEDALS = ['🥇', '🥈', '🥉'];

class Game {
  /**
   * 말은 "편(side)" 단위로 가진다. 개인전은 사람마다 편 하나, 팀전은 팀원이 한 편의 말을 함께 쓴다.
   * @param {{id:string,name:string,side?:string}[]} players 차례 순서대로
   * @param {number} pieceCount 편당 말 개수
   * @param {{rng?:()=>number, sideNames?:Record<string,string>, augments?:boolean, untilLast?:boolean}} [opts]
   *   untilLast: 꼴등 정하기 — 1등이 나와도 마지막 한 편이 남을 때까지 계속한다
   */
  constructor(players, pieceCount = 4, opts = {}) {
    if (typeof opts === 'function') opts = { rng: opts };
    // rotation: 차례 순서(인원이 적은 팀은 같은 사람이 여러 번 나올 수 있음), order: 참가자(중복 없음)
    this.rotation = players.map((p) => p.id);
    this.order = [...new Set(this.rotation)];
    this.teamMode = !!opts.teamMode;
    this.names = Object.fromEntries(players.map((p) => [p.id, p.name]));
    this.sideOf = Object.fromEntries(players.map((p) => [p.id, p.side ?? p.id]));
    this.sides = [...new Set(this.order.map((id) => this.sideOf[id]))];
    this.sideNames = { ...Object.fromEntries(players.map((p) => [this.sideOf[p.id], `${p.name} 님`])), ...opts.sideNames };
    this.pieceCount = pieceCount;
    this.rng = opts.rng ?? Math.random;
    this.pieces = {};
    for (const side of this.sides) {
      this.pieces[side] = Array.from({ length: pieceCount }, () => ({ pos: HOME, trail: [], stuck: 0 }));
    }
    this.turn = 0;
    this.phase = 'throw'; // draft | throw | move | over
    this.pending = [];
    this.bonus = 0; // 이번 차례에 남은 추가 던지기
    this.turnFlags = {};
    this.lastThrow = null;
    this.lastMove = null;
    this.winner = null; // 이긴 편 (1등)
    this.winners = []; // 이긴 편의 플레이어들
    this.untilLast = !!opts.untilLast;
    this.ranking = []; // 완주한 순서대로 편 (꼴등 정하기면 꼴등까지)
    this.loser = null; // 꼴등 편
    this.forfeited = []; // 나가서 기권한 편 (나간 순서)
    this.seq = 0;
    this.log = [];

    // 증강전
    this.augMode = !!opts.augments;
    this.aug = {}; // pid -> [{ id, charges, turns, revenge, lastFired }] (가진 증강 목록)
    this.offers = {}; // pid -> 후보 id 3개 (고르는 중인 사람만)
    this.drafters = []; // 지금 증강을 골라야 하는 사람들
    this.initialDraft = false; // 판 시작 때의 첫 선택 단계인지
    this.turnsOf = {}; // pid -> 내가 진행한 차례 수
    this.tiles = {}; // node -> tile type
    this.trapBy = {}; // node -> 함정술사가 놓은 편 (그 편 말은 걸리지 않음)
    this.jinxed = new Set();

    if (this.augMode) {
      this.phase = 'draft';
      this.initialDraft = true;
      this.drafters = [...this.order];
      for (const pid of this.order) {
        this.aug[pid] = [];
        this.turnsOf[pid] = 0;
      }
      const deck = shuffle(AUGMENTS.map((a) => a.id), this.rng);
      this.order.forEach((pid, i) => {
        this.offers[pid] = [0, 1, 2].map((k) => deck[(i * 3 + k) % deck.length]);
      });
      for (const t of TILE_SET) this.placeTile(t);
      this.say(`증강전! 각자 증강 카드를 고르세요. (내 ${DRAFT_TURNS.join('·')}번째 차례에 한 장씩 더 고릅니다)`);
    } else {
      this.startTurn();
      this.say(`${this.names[this.current]} 님부터 시작합니다.`);
    }
  }

  get current() {
    return this.rotation[this.turn];
  }

  /** 현재 차례인 사람의 편 */
  get side() {
    return this.sideOf[this.current];
  }

  say(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 100) this.log.shift();
  }

  // ---------- 증강 도우미 ----------
  /** pid가 가진 증강 id의 상태 객체 (없으면 undefined) */
  augOf(pid, id) {
    return this.aug[pid]?.find((a) => a.id === id);
  }

  has(pid, id) {
    return !!this.augOf(pid, id);
  }

  /** 편 안에 그 증강을 가진 사람 (없으면 undefined) */
  sideMember(side, id, pred = () => true) {
    return this.order.find((p) => this.sideOf[p] === side && this.has(p, id) && pred(this.augOf(p, id)));
  }

  stepsFor(pid, r, fromHome, stack) {
    if (r < 0) return r;
    let s = r;
    if (this.has(pid, 'lightfoot') && r === 1) s = 3;
    if (this.has(pid, 'sprint') && r >= 3) s += 1;
    if (this.has(pid, 'quickstart') && fromHome) s += 2;
    if (this.has(pid, 'porter') && stack >= 2) s += 1;
    return s;
  }

  /** 재사용 대기(cooldown) 증강이 지금 발동 가능한지 */
  ready(pid, id) {
    const a = this.augOf(pid, id);
    const cd = AUG_BY_ID[id].cooldown;
    return !cd || a.lastFired == null || a.turns - a.lastFired >= cd;
  }

  fire(pid, id) {
    const a = this.augOf(pid, id);
    a.lastFired = a.turns;
  }

  simOpts(pid) {
    return { shortcut: this.has(pid, 'shortcut') };
  }

  /** node에 있는 상대 말이 보호받는지. { side, by: 'shield'|'safe', pid? } */
  protection(node, attackerSide) {
    if (!this.augMode) return null;
    for (const sid of this.sides) {
      if (sid === attackerSide || !this.pieces[sid].some((q) => q.pos === node)) continue;
      if (SAFE_NODES.has(node) && this.sideMember(sid, 'safezone')) return { side: sid, by: 'safe' };
      const holder = this.sideMember(sid, 'shield', (a) => a.charges > 0);
      if (holder) return { side: sid, by: 'shield', pid: holder };
    }
    return null;
  }

  occupied(node) {
    return this.sides.some((sid) => this.pieces[sid].some((q) => q.pos === node));
  }

  placeTile(type) {
    const free = [];
    for (let n = 0; n <= 28; n++) {
      if (!NO_TILE_NODES.has(n) && !this.tiles[n] && !this.occupied(n)) free.push(n);
    }
    if (!free.length) return;
    this.tiles[free[Math.floor(this.rng() * free.length)]] = type;
  }

  // ---------- 진행 ----------
  /** pid에게 보여 줄 후보: 이미 가진 것 제외, '한 번 더 던지기' 계열은 MAX_EXTRA장까지, 시작 전용은 판 도중 제외 */
  offerFor(pid) {
    const owned = new Set(this.aug[pid].map((a) => a.id));
    const extra = this.aug[pid].filter((a) => EXTRA_THROW.has(a.id)).length;
    const pool = AUGMENTS.filter(
      (d) => !owned.has(d.id) && !START_ONLY.has(d.id) && !(extra >= MAX_EXTRA && EXTRA_THROW.has(d.id)),
    ).map((d) => d.id);
    return shuffle(pool, this.rng).slice(0, OFFER_COUNT);
  }

  /** 판 도중, 그 사람만 증강을 한 장 더 고르는 단계 */
  openDraft(pid) {
    this.offers = { [pid]: this.offerFor(pid) };
    this.drafters = [pid];
    this.phase = 'draft';
    this.say(`${this.names[pid]}: 🃏 ${this.turnsOf[pid]}번째 차례 — 증강을 한 장 더 고릅니다. (${this.aug[pid].length + 1}/${1 + DRAFT_TURNS.length})`);
  }

  pick(pid, augId) {
    if (this.phase !== 'draft') throw new Error('지금은 증강을 고를 수 없습니다.');
    if (!this.drafters.includes(pid)) throw new Error('지금은 고를 차례가 아닙니다.');
    if (!this.offers[pid]?.includes(augId)) throw new Error('고를 수 없는 증강입니다.');
    const def = AUG_BY_ID[augId];
    this.aug[pid].push({ id: augId, charges: def.initial ?? 0, turns: 0, revenge: false });
    this.drafters = this.drafters.filter((p) => p !== pid);
    delete this.offers[pid];
    if (this.drafters.length) return;
    if (this.initialDraft) {
      this.initialDraft = false;
      this.beginAfterDraft();
    } else {
      this.say(`${this.names[pid]}: ${def.icon} ${def.name} 획득!`);
      this.phase = 'throw';
    }
  }

  beginAfterDraft() {
    for (const pid of this.order) {
      const def = AUG_BY_ID[this.aug[pid][0].id];
      this.say(`${this.names[pid]}: ${def.icon} ${def.name}`);
      if (this.has(pid, 'headstart')) {
        const p = this.pieces[this.sideOf[pid]].find((q) => q.pos === HOME);
        if (p) {
          if (this.tiles[5]) {
            const t = this.tiles[5];
            delete this.tiles[5];
            this.placeTile(t);
          }
          p.pos = 5;
          p.trail = [1, 2, 3, 4, 5];
        }
      }
    }
    this.phase = 'throw';
    while (this.finished(this.side)) this.turn = (this.turn + 1) % this.rotation.length;
    this.startTurn();
    this.say(`${this.names[this.current]} 님부터 시작합니다.`);
  }

  startTurn() {
    this.bonus = 0;
    this.turnFlags = {};
    if (!this.augMode) return;
    const pid = this.current;
    const name = this.names[pid];
    this.turnsOf[pid]++;
    for (const a of this.aug[pid]) {
      const def = AUG_BY_ID[a.id];
      a.turns++;
      if (def.every && a.turns % def.every === 0) {
        if (def.id === 'doublethrow') {
          this.bonus++;
          this.say(`${name}: 🎲 연타! 이번 차례에 한 번 더 던집니다.`);
        } else if (a.charges < def.max) {
          a.charges++;
          this.say(`${name}: ${def.icon} ${def.name} 충전`);
        }
      }
      if (a.revenge) {
        a.revenge = false;
        this.fire(pid, 'revenge');
        this.bonus++;
        this.say(`${name}: 🔥 복수심! 한 번 더 던집니다.`);
      }
    }
    // 내 8·16번째 차례: 증강 한 장 더
    if (DRAFT_TURNS.includes(this.turnsOf[pid])) this.openDraft(pid);
  }

  legalMoves() {
    if (this.phase !== 'move') return [];
    const pid = this.current;
    const side = this.side;
    const mine = this.pieces[side];
    const opts = this.simOpts(pid);
    const moves = [];
    this.pending.forEach((r, ri) => {
      const seen = new Set();
      for (const p of mine) {
        if (p.pos === DONE || seen.has(p.pos)) continue;
        if (p.pos === HOME && r < 0) continue;
        seen.add(p.pos);
        const group = p.pos === HOME ? [p] : mine.filter((q) => q.pos === p.pos);
        if (group.some((q) => q.stuck > 0)) continue;
        const steps = this.stepsFor(pid, r, p.pos === HOME, group.length);
        const sim = simulate(p, steps, opts);
        let captures = 0;
        let joins = false;
        if (sim.dest !== DONE) {
          for (const sid of this.sides) {
            const n = this.pieces[sid].filter((q) => q.pos === sim.dest).length;
            if (sid === side) joins = n > 0;
            else captures += n;
          }
        }
        const prot = sim.dest !== DONE ? this.protection(sim.dest, side) : null;
        moves.push({
          resultIndex: ri, result: r, steps, from: p.pos, dest: sim.dest, path: sim.path, stack: group.length,
          captures, joins, tile: sim.dest !== DONE && this.trapBy[sim.dest] !== side ? this.tiles[sim.dest] ?? null : null, protectedBy: prot?.by ?? null,
        });
      }
    });
    return moves;
  }

  throw(pid, forced = null) {
    if (this.phase !== 'throw') throw new Error('지금은 윷을 던질 수 없습니다.');
    if (pid !== this.current) throw new Error('내 차례가 아닙니다.');
    const t = forced ? { sticks: STICKS_FOR[forced], result: forced } : throwSticks(this.rng, this.has(pid, 'lucky') ? 0.66 : 0.6);
    let r = t.result;
    const notes = [];
    if (r === -1 && this.has(pid, 'blessing')) {
      r = 4;
      notes.push('🍀 전화위복! 빽도가 윷으로');
    }
    if (this.jinxed.has(pid)) {
      this.jinxed.delete(pid);
      if (r > 1) {
        r -= 1;
        notes.push(`🌀 훼방으로 ${RESULT_NAMES[r]}(으)로 줄어듦`);
      }
    }
    this.pending.push(r);
    this.lastThrow = { sticks: t.sticks, result: r, raw: t.result, chosen: !!forced, by: pid, seq: ++this.seq };
    const head = `${this.names[pid]}: ${forced ? '🎯 ' : ''}${RESULT_NAMES[r]}`;
    const tail = notes.length ? ` (${notes.join(', ')})` : '';
    if (r >= 4) {
      this.say(`${head}! 한 번 더 던집니다.${tail}`);
      return t;
    }
    if (this.bonus > 0) {
      this.bonus--;
      this.say(`${head} — 추가로 한 번 더!${tail}`);
      return t;
    }
    this.say(head + tail);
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
    const opts = this.simOpts(pid);
    const sim = simulate(group[0], m.steps, opts);
    let { dest, trail } = sim;
    const path = sim.path.slice();
    const notes = [];
    let sticky = false;
    let tileHit = null;

    // 1) 특수 칸
    const tile = dest !== DONE && this.trapBy[dest] !== side ? this.tiles[dest] : null;
    if (tile) {
      delete this.tiles[dest];
      delete this.trapBy[dest];
      const info = TILES[tile];
      tileHit = { type: tile, node: dest, ignored: false };
      if (info.bad && this.has(pid, 'immune')) {
        tileHit.ignored = true;
        this.bonus++;
        notes.push(`🥾 ${info.name}을 부수고 한 번 더`);
      } else if (tile === 'pit') {
        const t = trail.slice(0, -2);
        dest = t.length ? t[t.length - 1] : HOME;
        trail = t;
        path.push(dest);
        notes.push(dest === HOME ? '🕳️ 구덩이에 빠져 처음으로' : '🕳️ 구덩이에 빠져 2칸 뒤로');
      } else if (tile === 'sticky') {
        sticky = true;
        notes.push('🍯 끈끈이에 붙음');
      } else if (tile === 'wind') {
        const s2 = simulate({ pos: dest, trail }, 2, opts);
        dest = s2.dest;
        trail = s2.trail;
        path.push(...s2.path);
        notes.push('🍃 순풍을 타고 2칸 더');
      } else if (tile === 'chance') {
        this.bonus++;
        notes.push('🎁 기회! 한 번 더 던짐');
      }
    }

    // 2) 보호(방패·안전지대): 한 칸 앞에 멈춘다
    let blocked = null;
    if (dest !== DONE && dest !== HOME) {
      const prot = this.protection(dest, side);
      if (prot) {
        blocked = prot.by;
        if (prot.by === 'shield') this.augOf(prot.pid, 'shield').charges--;
        trail = trail.slice(0, -1);
        dest = trail.length ? trail[trail.length - 1] : HOME;
        path.push(dest);
        notes.push(prot.by === 'shield' ? `🛡️ ${this.sideNames[prot.side]}의 방패에 막힘` : '🏯 안전지대라 잡을 수 없음');
      }
    }

    // 3) 배치
    const joins = dest !== HOME && dest !== DONE && mine.some((p) => p.pos === dest && !group.includes(p));
    for (const p of group) {
      p.pos = dest;
      p.trail = dest === HOME || dest === DONE ? [] : trail.slice();
      if (dest === HOME) p.stuck = 0;
    }
    if (sticky && dest !== HOME && dest !== DONE) for (const p of mine) if (p.pos === dest) p.stuck = 2;
    this.pending.splice(resultIndex, 1);

    // 4) 잡기
    let captured = 0;
    if (dest !== DONE && dest !== HOME) {
      for (const sid of this.sides) {
        if (sid === side) continue;
        let hit = 0;
        for (const q of this.pieces[sid]) {
          if (q.pos === dest) {
            q.pos = HOME;
            q.trail = [];
            q.stuck = 0;
            hit++;
          }
        }
        if (hit) {
          captured += hit;
          const avenger = this.sideMember(sid, 'revenge');
          if (avenger && this.ready(avenger, 'revenge')) this.augOf(avenger, 'revenge').revenge = true;
          if (this.has(pid, 'plunder') && this.ready(pid, 'plunder')) {
            const loot = this.plunder(pid, sid);
            this.fire(pid, 'plunder');
            if (loot) notes.push(loot);
            else {
              this.bonus++;
              notes.push('💰 약탈자! 방해할 충전이 없어 대신 한 번 더');
            }
          }
        }
      }
    }
    if (tileHit) this.placeTile(tileHit.type);

    // 5) 추가 던지기
    if (captured) {
      this.bonus += 1;
      if (this.has(pid, 'hunter') && this.ready(pid, 'hunter')) {
        this.fire(pid, 'hunter');
        this.bonus += 1;
        notes.push('🏹 사냥꾼! 두 번 더');
      }
    }
    if (dest === DONE && this.has(pid, 'finisher')) {
      this.bonus++;
      notes.push('🏁 마무리! 한 번 더');
    }
    if (joins && this.has(pid, 'piggyback') && this.ready(pid, 'piggyback')) {
      this.fire(pid, 'piggyback');
      this.bonus++;
      notes.push('🤝 업기 달인! 한 번 더');
    }

    const who = this.names[pid];
    const rname = RESULT_NAMES[m.result];
    const unit = group.length > 1 ? `${group.length}동 업은 말` : '말';
    let text;
    if (dest === DONE) text = `${who}: ${rname}(으)로 ${unit} 완주!`;
    else if (captured) text = `${who}: ${rname}(으)로 상대 말 ${captured}개 잡음! 한 번 더 던집니다.`;
    else if (joins) text = `${who}: ${rname}(으)로 말을 업었습니다.`;
    else text = `${who}: ${rname}(으)로 이동`;
    if (notes.length) text += ` — ${notes.join(', ')}`;
    this.say(text);

    this.lastMove = {
      by: pid, side, from, dest, path: path.filter((n) => n !== HOME && n !== DONE), count: group.length,
      captured, tile: tileHit, blocked, seq: ++this.seq,
    };

    if (mine.every((p) => p.pos === DONE)) {
      this.finishSide(side);
      return;
    }
    if (this.bonus > 0) {
      this.bonus--;
      this.phase = 'throw';
      return;
    }
    this.settle();
  }

  /** 한 편이 말을 모두 내보냄 */
  finishSide(side) {
    this.ranking.push(side);
    this.pending = [];
    this.bonus = 0;
    const place = this.ranking.length;
    const left = this.aliveSides();
    if (!this.winner) {
      this.winner = side;
      this.winners = this.order.filter((id) => this.sideOf[id] === side);
    }
    if (!this.untilLast) {
      this.phase = 'over';
      this.say(`🎉 ${this.sideNames[side]} 승리!`);
      return;
    }
    const medal = MEDALS[place - 1] ?? '🏅';
    if (left.length <= 1) {
      this.say(`${medal} ${this.sideNames[side]} ${place}등!`);
      this.conclude();
      return;
    }
    this.say(`${medal} ${this.sideNames[side]} ${place}등! 나머지끼리 꼴등을 가립니다.`);
    this.nextTurn();
  }

  /** 완주했거나 기권해서 차례에서 빠진 편 */
  finished(side) {
    return this.ranking.includes(side) || this.forfeited.includes(side);
  }

  /** 아직 판에서 겨루는 편 */
  aliveSides() {
    return this.sides.filter((s) => !this.finished(s));
  }

  /**
   * 겨루는 편이 하나 이하로 남았을 때 판을 끝낸다.
   * 남은 편이 다음 순위(1등이 아직 없으면 승리), 꼴등 정하기면 기권한 편이 맨 아래(늦게 나간 편이 위).
   */
  conclude() {
    this.pending = [];
    this.bonus = 0;
    for (const s of this.aliveSides()) {
      this.ranking.push(s);
      if (!this.winner) {
        this.winner = s;
        this.winners = this.order.filter((id) => this.sideOf[id] === s);
        this.say(`🎉 ${this.sideNames[s]} 승리!`);
      } else if (this.untilLast && this.forfeited.length) {
        this.say(`${MEDALS[this.ranking.length - 1] ?? '🏅'} ${this.sideNames[s]} ${this.ranking.length}등!`);
      }
    }
    if (this.untilLast) {
      this.ranking.push(...[...this.forfeited].reverse());
      this.loser = this.ranking.length > 1 ? this.ranking[this.ranking.length - 1] : null;
      if (this.loser) this.say(`🐢 ${this.sideNames[this.loser]} 꼴등 확정!`);
    }
    this.phase = 'over';
  }

  /**
   * 플레이어를 판에서 뺀다(나가기/연결 끊긴 뒤 30초).
   * 팀원이 남아 있으면 그 팀원이 팀 차례를 모두 맡고, 없으면 그 편은 기권 — 말을 판에서 치우고 차례에서 빠진다.
   */
  removePlayer(pid) {
    if (this.phase === 'over' || !this.order.includes(pid)) return;
    const side = this.sideOf[pid];
    const name = this.names[pid];
    this.order = this.order.filter((p) => p !== pid);
    this.drafters = this.drafters.filter((p) => p !== pid);
    delete this.offers[pid];
    this.jinxed.delete(pid);
    const mate = this.order.find((p) => this.sideOf[p] === side);
    if (mate) {
      this.rotation = this.rotation.map((id) => (id === pid ? mate : id));
      this.say(`🚪 ${name} 님이 나갔습니다. ${this.names[mate]} 님이 ${this.sideNames[side]} 차례를 모두 맡습니다.`);
    } else {
      this.forfeited.push(side);
      this.pieces[side] = [];
      for (const [node, by] of Object.entries(this.trapBy)) if (by === side) delete this.trapBy[node];
      this.say(this.teamMode ? `🚪 ${name} 님이 나가서 ${this.sideNames[side]} 기권! 말을 판에서 치웁니다.` : `🚪 ${name} 님이 나가서 기권! 말을 판에서 치웁니다.`);
    }
    if (this.phase === 'draft' && !this.drafters.length) {
      if (this.initialDraft) {
        this.initialDraft = false;
        if (this.aliveSides().length > 1) return this.beginAfterDraft();
      } else this.phase = 'throw';
    }
    if (this.aliveSides().length <= 1) return this.conclude();
    if (this.phase !== 'draft' && this.finished(this.side)) {
      this.pending = [];
      this.bonus = 0;
      this.nextTurn();
    }
  }

  /** 쓸 수 없는 결과(판에 말 없는 빽도, 끈끈이로 묶인 말뿐일 때 등)를 버리고, 남은 게 없으면 차례 넘김 */
  settle() {
    if (this.phase !== 'move') return;
    const usable = new Set(this.legalMoves().map((m) => m.resultIndex));
    const kept = this.pending.filter((_, i) => usable.has(i));
    if (kept.length < this.pending.length) {
      const lost = this.pending.filter((_, i) => !usable.has(i)).map((r) => RESULT_NAMES[r]);
      this.say(`움직일 수 있는 말이 없어 ${lost.join('·')}은(는) 버립니다.`);
    }
    this.pending = kept;
    if (this.pending.length) return;
    if (this.bonus > 0) {
      this.bonus--;
      this.phase = 'throw';
      return;
    }
    this.nextTurn();
  }

  nextTurn() {
    for (const p of this.pieces[this.side]) if (p.stuck > 0) p.stuck--;
    // 이미 완주한 편은 차례에서 빠진다
    do this.turn = (this.turn + 1) % this.rotation.length;
    while (this.finished(this.side));
    this.phase = 'throw';
    this.pending = [];
    this.startTurn();
  }

  // ---------- 능동 증강 ----------
  canUse(pid, id) {
    if (!this.augMode || pid !== this.current) return false;
    const a = this.augOf(pid, id);
    const def = a && AUG_BY_ID[id];
    if (!def || def.kind !== 'active' || a.charges <= 0) return false;
    switch (id) {
      case 'reroll': return this.phase === 'move' && this.pending.length > 0;
      case 'choose': return this.phase === 'throw';
      case 'jinx': return (this.phase === 'throw' || this.phase === 'move') && !!this.jinxTarget(pid);
      case 'gust': return (this.phase === 'throw' || this.phase === 'move') && this.gustCandidates().length > 0;
      case 'freeze': return (this.phase === 'throw' || this.phase === 'move') && this.freezeCandidates().length > 0;
      case 'trapper': return (this.phase === 'throw' || this.phase === 'move') && this.trapCandidates().length > 0;
      case 'lightning': return (this.phase === 'throw' || this.phase === 'move') && this.lightningCandidates().length > 0;
    }
    return false;
  }

  jinxTarget(pid) {
    for (let k = 1; k < this.rotation.length; k++) {
      const id = this.rotation[(this.turn + k) % this.rotation.length];
      if (this.sideOf[id] !== this.sideOf[pid] && !this.finished(this.sideOf[id])) return id;
    }
    return null;
  }

  /** 돌풍으로 밀 수 있는 상대 묶음: 한 칸 뒤가 비어 있거나 같은 편 말만 있는 곳 */
  gustCandidates() {
    const side = this.side;
    const out = [];
    for (const sid of this.sides) {
      if (sid === side) continue;
      const seen = new Set();
      for (const p of this.pieces[sid]) {
        if (p.pos === HOME || p.pos === DONE || seen.has(p.pos)) continue;
        seen.add(p.pos);
        if (p.trail.length < 2) continue;
        const back = p.trail[p.trail.length - 2];
        const blocked = this.sides.some((s) => s !== sid && this.pieces[s].some((q) => q.pos === back));
        if (!blocked) out.push({ side: sid, from: p.pos, to: back });
      }
    }
    return out;
  }

  /** 판 위 상대 말 묶음(칸마다 하나). pred로 거른다. */
  oppGroups(pred = () => true) {
    const out = [];
    for (const sid of this.sides) {
      if (sid === this.side) continue;
      const seen = new Set();
      for (const p of this.pieces[sid]) {
        if (p.pos === HOME || p.pos === DONE || seen.has(p.pos)) continue;
        seen.add(p.pos);
        const grp = { side: sid, from: p.pos, piece: p };
        if (pred(grp)) out.push(grp);
      }
    }
    return out;
  }

  /** 빙결: 아직 얼지 않은 상대 묶음 */
  freezeCandidates() {
    return this.oppGroups((g) => !this.pieces[g.side].some((q) => q.pos === g.from && q.stuck > 0));
  }

  /** 번개: 방패·안전지대로 보호받지 않는 상대 묶음 */
  lightningCandidates() {
    return this.oppGroups((g) => !this.protection(g.from, this.side));
  }

  /** 함정술사: 상대 말 앞 1~3칸 중 비어 있고 함정을 놓을 수 있는 칸 */
  trapCandidates() {
    const out = [];
    for (const g of this.oppGroups()) {
      for (let k = 1; k <= 3; k++) {
        const dest = simulate(g.piece, k).dest;
        if (dest === DONE || dest === HOME || NO_TILE_NODES.has(dest) || this.tiles[dest] || this.occupied(dest)) continue;
        out.push({ side: g.side, from: g.from, node: dest });
      }
    }
    return out;
  }

  /** 약탈자: 잡힌 편의 충전된 능동 증강 하나의 충전을 없앤다(나는 얻지 않음). 문구를 돌려준다(없으면 null). */
  plunder(pid, victimSide) {
    const loot = [];
    for (const vid of this.order) {
      if (this.sideOf[vid] !== victimSide) continue;
      for (const a of this.aug[vid] ?? []) {
        if (AUG_BY_ID[a.id].kind === 'active' && a.charges > 0) loot.push({ vid, a });
      }
    }
    if (!loot.length) return null;
    const { vid, a } = loot[Math.floor(this.rng() * loot.length)];
    const def = AUG_BY_ID[a.id];
    a.charges--;
    return `💰 약탈자! ${this.names[vid]} 님의 ${def.name} 충전을 없앰`;
  }

  useAbility(pid, id, choice) {
    if (!this.augMode) throw new Error('증강전이 아닙니다.');
    if (pid !== this.current) throw new Error('내 차례에만 쓸 수 있습니다.');
    if (!this.canUse(pid, id)) throw new Error('지금은 쓸 수 없습니다.');
    const a = this.augOf(pid, id);
    const name = this.names[pid];
    switch (id) {
      case 'reroll': {
        a.charges--;
        const old = this.pending.pop();
        this.say(`${name}: 🔁 ${RESULT_NAMES[old]}을(를) 버리고 다시 던집니다.`);
        this.phase = 'throw';
        this.throw(pid);
        break;
      }
      case 'choose': {
        const r = Number(choice);
        if (![1, 2, 3, 4].includes(r)) throw new Error('도·개·걸·윷 중에서 고르세요.');
        a.charges--;
        this.throw(pid, r);
        break;
      }
      case 'jinx': {
        const target = this.jinxTarget(pid);
        a.charges--;
        this.jinxed.add(target);
        this.say(`${name}: 🌀 ${this.names[target]} 님에게 훼방! 다음 첫 결과가 한 칸 줄어듭니다.`);
        break;
      }
      case 'gust': {
        const cands = this.gustCandidates();
        const c = cands[Math.floor(this.rng() * cands.length)];
        a.charges--;
        for (const q of this.pieces[c.side]) {
          if (q.pos === c.from) {
            q.trail = q.trail.slice(0, -1);
            q.pos = c.to;
          }
        }
        this.lastMove = { by: pid, side: c.side, from: c.from, dest: c.to, path: [c.to], count: 0, captured: 0, gust: true, seq: ++this.seq };
        this.say(`${name}: 🌬️ 돌풍! ${this.sideNames[c.side]}의 말을 한 칸 뒤로 밀었습니다.`);
        break;
      }
      case 'freeze': {
        const cands = this.freezeCandidates();
        const c = cands[Math.floor(this.rng() * cands.length)];
        a.charges--;
        for (const q of this.pieces[c.side]) if (q.pos === c.from) q.stuck = 1;
        this.lastMove = { by: pid, side: c.side, from: c.from, dest: c.from, path: [], count: 0, captured: 0, freeze: true, seq: ++this.seq };
        this.say(`${name}: ❄️ 빙결! ${this.sideNames[c.side]}의 말 하나가 얼어붙어 다음 차례에 움직일 수 없습니다.`);
        break;
      }
      case 'trapper': {
        const cands = this.trapCandidates();
        const c = cands[Math.floor(this.rng() * cands.length)];
        a.charges--;
        this.tiles[c.node] = 'pit';
        this.trapBy[c.node] = this.side;
        // 두 번째는 끈끈이: 다른 칸(가능하면 다른 상대 말 앞)
        const rest = cands.filter((x) => x.node !== c.node);
        const c2 = rest.find((x) => x.side !== c.side || x.from !== c.from) ?? rest[0];
        if (c2) {
          this.tiles[c2.node] = 'sticky';
          this.trapBy[c2.node] = this.side;
        }
        this.lastMove = { by: pid, side: c.side, from: c.node, dest: c.node, path: [], count: 0, captured: 0, trap: true, seq: ++this.seq };
        this.say(`${name}: 🪤 함정술사! ${this.sideNames[c.side]}의 말 앞에 구덩이를 놓았습니다.`);
        break;
      }
      case 'lightning': {
        const cands = this.lightningCandidates();
        const c = cands[Math.floor(this.rng() * cands.length)];
        a.charges--;
        let n = 0;
        for (const q of this.pieces[c.side]) {
          if (q.pos === c.from) {
            q.pos = HOME;
            q.trail = [];
            q.stuck = 0;
            n++;
          }
        }
        this.lastMove = { by: pid, side: c.side, from: c.from, dest: HOME, path: [], count: 0, captured: 0, lightning: true, seq: ++this.seq };
        this.say(`${name}: ⚡ 번개! ${this.sideNames[c.side]}의 말 ${n}개가 처음으로 돌아갔습니다.`);
        break;
      }
    }
  }

  /** 잡기 > 완주 > 업기 > 좋은 칸 > 가장 멀리 */
  bestMove() {
    const score = (m) =>
      (m.protectedBy ? 0 : m.captures * 100) + (m.dest === DONE ? 50 : 0) + (m.joins ? 10 : 0) +
      (m.tile && TILES[m.tile].bad ? -20 : m.tile ? 15 : 0) + m.steps;
    return this.legalMoves().sort((a, b) => score(b) - score(a))[0];
  }

  /** 시간 초과: 능력은 아껴 두고 던지기/이동만 대신 한다 */
  timeoutStep() {
    const pid = this.current;
    if (this.phase === 'throw') return this.throw(pid);
    if (this.phase !== 'move') return;
    const m = this.bestMove();
    this.move(pid, m.resultIndex, m.from);
  }

  /** 자동 진행(접속이 끊긴 플레이어 대신). 잡기 > 완주 > 업기 > 가장 멀리. */
  autoStep() {
    if (this.phase === 'draft') {
      const pid = this.drafters[0];
      return this.pick(pid, this.offers[pid][0]);
    }
    const pid = this.current;
    for (const a of this.aug[pid] ?? []) {
      if (!this.canUse(pid, a.id)) continue;
      if (a.id === 'choose') return this.useAbility(pid, a.id, 4);
      if (['jinx', 'gust', 'freeze', 'trapper', 'lightning'].includes(a.id)) return this.useAbility(pid, a.id, null);
      if (a.id === 'reroll' && Math.max(...this.pending) <= 1) return this.useAbility(pid, a.id, null);
    }
    this.timeoutStep();
  }

  toJSON() {
    const augView = {};
    for (const [pid, list] of Object.entries(this.aug)) {
      augView[pid] = list.map((a) => {
        const cd = AUG_BY_ID[a.id].cooldown;
        const rest = cd && a.lastFired != null ? Math.max(0, cd - (a.turns - a.lastFired)) : 0;
        return { id: a.id, charges: a.charges, turns: a.turns, rest, canUse: this.canUse(pid, a.id) };
      });
    }
    return {
      order: this.order,
      teamMode: this.teamMode,
      sides: this.sides,
      sideOf: this.sideOf,
      sideNames: this.sideNames,
      pieceCount: this.pieceCount,
      pieces: Object.fromEntries(Object.entries(this.pieces).map(([sid, ps]) => [sid, ps.map((p) => p.pos)])),
      stuck: Object.fromEntries(Object.entries(this.pieces).map(([sid, ps]) => [sid, ps.map((p) => p.stuck > 0)])),
      current: this.current,
      side: this.side,
      phase: this.phase,
      pending: this.pending,
      bonus: this.bonus,
      lastThrow: this.lastThrow,
      lastMove: this.lastMove,
      winner: this.winner,
      winners: this.winners,
      untilLast: this.untilLast,
      ranking: this.ranking,
      loser: this.loser,
      forfeited: this.forfeited,
      legalMoves: this.legalMoves(),
      log: this.log.slice(-40),
      augMode: this.augMode,
      ...(this.augMode && {
        augDefs: AUGMENTS,
        tileDefs: TILES,
        aug: augView,
        drafters: this.drafters,
        initialDraft: this.initialDraft,
        draftTurns: DRAFT_TURNS,
        turnsOf: this.turnsOf,
        picked: Object.fromEntries(this.order.map((p) => [p, !this.drafters.includes(p)])),
        offers: this.phase === 'draft' ? this.offers : {},
        tiles: this.tiles,
        jinxed: [...this.jinxed],
      }),
    };
  }
}

module.exports = { Game, simulate, throwSticks, nextNode, HOME, DONE, RESULT_NAMES };

'use strict';

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game');
const { AUGMENTS, TILES, DRAFT_TURNS, OFFER_COUNT } = require('./augments');

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 6; // 개인전 최대 인원
const TEAM_SIZE = 2; // 팀당 인원
const COLORS = ['red', 'blue', 'yellow', 'green', 'purple', 'orange'];
const TEAMS = [
  { side: 'team0', name: '홍팀', color: 'red' },
  { side: 'team1', name: '청팀', color: 'blue' },
  { side: 'team2', name: '녹팀', color: 'green' },
];
const AWAY_GRACE_MS = 10_000; // 접속이 끊긴 플레이어 차례를 자동 진행하기 전 대기 시간
const KICK_MS = 30_000; // 접속이 끊긴 뒤 이 시간 안에 돌아오지 않으면 퇴장(게임 중이면 기권)
const AUTO_STEP_MS = 1_200;
const TURN_MS = 10_000; // 차례마다 던지기/이동 제한 시간
const DRAFT_MS = 20_000; // 증강 고르기 제한 시간
const EMPTY_ROOM_TTL_MS = 2 * 60_000;

const app = express();
// 증강 도감(? 버튼)용 정적 데이터
app.get('/api/augments', (_req, res) => res.json({ augments: AUGMENTS, tiles: TILES, draftTurns: DRAFT_TURNS, offerCount: OFFER_COUNT }));
app.use(express.static(path.join(__dirname, '..', 'public')));
const server = http.createServer(app);
const io = new Server(server);

/** code -> room */
const rooms = new Map();
/** token -> room code */
const tokenRoom = new Map();

const publicId = (token) => crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 12);

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join('');
  while (rooms.has(code));
  return code;
}

const colorOf = (room, p) => (room.mode === 'team' ? TEAMS[p.team].color : p.color);

function view(room) {
  let game = null;
  if (room.game) {
    game = room.game.toJSON();
    // 편 색: 팀전은 팀 색, 개인전은 그 사람 색
    game.sideColors = Object.fromEntries(
      game.sides.map((sid) => {
        const team = TEAMS.find((t) => t.side === sid);
        return [sid, team ? team.color : room.players.find((p) => p.id === sid)?.color ?? 'red'];
      }),
    );
  }
  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    maxPlayers: MAX_PLAYERS,
    teamCount: room.teamCount ?? 2,
    augment: room.augment,
    gameNo: room.gameNo ?? 0,
    deadlineIn: room.deadline ? Math.max(0, room.deadline - Date.now()) : null,
    turnMs: room.game?.phase === 'draft' ? DRAFT_MS : TURN_MS,
    untilLast: room.untilLast,
    teams: TEAMS.slice(0, room.teamCount ?? 2).map(({ name, color }) => ({ name, color })),
    pieceCount: room.pieceCount,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: colorOf(room, p),
      team: p.team,
      connected: p.connected,
      left: p.left,
      kickIn: !p.connected && !p.left && p.kickAt ? Math.max(0, p.kickAt - Date.now()) : null,
    })),
    chat: room.chat.slice(-50),
    game,
  };
}

/** 인원이 적은 팀 번호 */
function smallerTeam(room) {
  let best = 0;
  let bestN = Infinity;
  for (let t = 0; t < (room.teamCount ?? 2); t++) {
    const n = room.players.filter((p) => p.team === t).length;
    if (n < bestN) [best, bestN] = [t, n];
  }
  return best;
}

/** 팀 구성이 시작 가능한지. 2:2는 2명씩 꽉 차야 하고, 2:2:2는 팀마다 1~2명이면 된다. 문제가 있으면 이유 문자열 */
function teamProblem(room) {
  const sizes = TEAMS.slice(0, room.teamCount ?? 2).map((_, ti) => room.players.filter((p) => p.team === ti).length);
  if ((room.teamCount ?? 2) === 2) return sizes.every((n) => n === TEAM_SIZE) ? null : `2:2는 ${TEAM_SIZE}명씩 팀이 맞아야 시작할 수 있습니다.`;
  if (sizes.some((n) => n > TEAM_SIZE)) return `한 팀은 최대 ${TEAM_SIZE}명입니다.`;
  if (sizes.some((n) => n < 1)) return '2:2:2는 팀마다 1명 이상 있어야 시작할 수 있습니다.';
  return null;
}

/** 배열을 섞은 새 배열 */
function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 시작 순서와 편 정보. 순서는 판마다 무작위.
 * 개인전은 사람 순서를 섞고, 팀전은 팀 순서와 팀 안 순서를 섞은 뒤 팀끼리 번갈아 (예: 청1 → 홍1 → 청2 → 홍2).
 * 인원이 모자란 팀은 같은 사람이 매번 던져서 팀끼리는 항상 한 번씩 번갈아 차례가 돈다. (예: 2:1:1 → 홍1 청 녹 홍2 청 녹)
 */
function lineup(room) {
  if (room.mode !== 'team') return { players: shuffled(room.players).map((p) => ({ id: p.id, name: p.name })), sideNames: {} };
  const used = TEAMS.slice(0, room.teamCount ?? 2);
  const groups = shuffled(used.map((t, ti) => ({ side: t.side, members: shuffled(room.players.filter((p) => p.team === ti)) })));
  const rounds = Math.max(...groups.map((g) => g.members.length));
  const players = [];
  for (let i = 0; i < rounds; i++) for (const { side, members: m } of groups) players.push({ id: m[i % m.length].id, name: m[i % m.length].name, side });
  const sideNames = Object.fromEntries(used.map((t) => [t.side, t.name]));
  return { players, sideNames };
}

function broadcast(room) {
  // 게임이 끝나면 채팅을 비운다 (판마다 한 번)
  if (room.game?.phase === 'over' && room.chatClearedNo !== room.gameNo) {
    room.chatClearedNo = room.gameNo;
    room.chat = [];
  }
  scheduleAuto(room);
  io.to(room.code).emit('room', view(room));
}

/** 접속이 끊긴 사람을 대신 움직이기까지 남은 시간 */
function awayDelay(p) {
  return p.left ? AUTO_STEP_MS : Math.max(AUTO_STEP_MS, AWAY_GRACE_MS - (Date.now() - (p.awaySince ?? 0)));
}

/**
 * 제한 시간 관리.
 * - 증강 고르기: 20초 (끊긴 사람은 더 빨리 자동 선택)
 * - 던지기/이동: 10초. 게임 상태가 바뀔 때만 다시 10초가 된다(채팅 등으로는 초기화되지 않음)
 * - 끊긴 사람 차례: 기존처럼 잠시 기다렸다가 자동 진행
 */
function scheduleAuto(room) {
  clearTimeout(room.autoTimer);
  const g = room.game;
  if (!g || g.phase === 'over') {
    room.deadline = null;
    room.turnKey = null;
    return;
  }
  const now = Date.now();

  if (g.phase === 'draft') {
    room.draftDeadline ??= now + DRAFT_MS;
    room.deadline = room.draftDeadline;
    const waiting = room.players.filter((p) => g.drafters.includes(p.id));
    if (!waiting.length) return;
    const due = (p) => (p.connected ? room.draftDeadline : now + awayDelay(p));
    const delay = Math.max(0, Math.min(...waiting.map(due)) - now);
    room.autoTimer = setTimeout(() => {
      const t = Date.now();
      for (const p of waiting) {
        if (room.game?.phase !== 'draft' || !room.game.drafters.includes(p.id)) continue;
        if (due(p) <= t + 50) {
          if (p.connected) room.game.say(`⏰ ${p.name} 님 시간 초과 — 첫 번째 증강으로 골랐습니다.`);
          room.game.pick(p.id, room.game.offers[p.id][0]);
        }
      }
      broadcast(room);
    }, delay);
    return;
  }
  room.draftDeadline = null;

  const p = room.players.find((x) => x.id === g.current);
  if (!p) return;
  const key = `${g.seq}|${g.phase}|${g.current}|${g.pending.length}|${p.connected}`;
  if (room.turnKey !== key) {
    room.turnKey = key;
    room.deadline = now + (p.connected ? TURN_MS : awayDelay(p));
  }
  room.autoTimer = setTimeout(() => {
    try {
      if (p.connected) {
        room.game.say(`⏰ ${p.name} 님 시간 초과 — 자동으로 ${room.game.phase === 'throw' ? '던졌습니다' : '옮겼습니다'}.`);
        room.game.timeoutStep();
      } else {
        room.game.autoStep();
      }
    } catch (e) {
      console.error('자동 진행 실패', e);
      return;
    }
    broadcast(room);
  }, Math.max(0, room.deadline - now));
}

function pickColor(room) {
  return COLORS.find((c) => !room.players.some((p) => p.color === c));
}

function removeRoomLater(room) {
  clearTimeout(room.deleteTimer);
  if (room.players.some((p) => p.connected)) return;
  room.deleteTimer = setTimeout(() => {
    if (room.players.some((p) => p.connected)) return;
    clearTimeout(room.autoTimer);
    for (const p of room.players) tokenRoom.delete(p.token);
    rooms.delete(room.code);
  }, EMPTY_ROOM_TTL_MS);
}

function attach(socket, room, player) {
  clearTimeout(player.kickTimer);
  player.kickAt = null;
  player.connected = true;
  player.left = false;
  player.awaySince = null;
  player.socketId = socket.id;
  clearTimeout(room.deleteTimer);
  socket.data.code = room.code;
  socket.join(room.code);
}

function leaveRoom(socket) {
  const room = rooms.get(socket.data.code);
  socket.data.code = null;
  if (!room) return;
  socket.leave(room.code);
  const player = room.players.find((p) => p.token === socket.data.token);
  if (!player) return;
  kickPlayer(room, player);
}

/**
 * 방에서 내보낸다. 게임 중이면 판에서 빠지고(팀원이 없으면 기권 — 말을 치움), 다시 들어올 수 없다.
 * 이름·색은 판이 끝날 때까지 기록용으로 남겨 둔다.
 */
function kickPlayer(room, player) {
  clearTimeout(player.kickTimer);
  player.kickAt = null;
  tokenRoom.delete(player.token);
  player.token = `left:${crypto.randomUUID()}`;
  player.connected = false;
  const inGame = room.game && room.game.phase !== 'over';
  if (inGame) {
    player.left = true;
    room.game.removePlayer(player.id);
    room.turnKey = null;
  } else {
    room.players = room.players.filter((p) => p !== player);
  }
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected);
    if (next) room.hostId = next.id;
  }
  // 접속 중인 사람도, 돌아올 수 있는(30초 유예 중인) 사람도 없으면 방을 바로 지운다
  if (!room.players.some((p) => p.connected || p.kickAt)) {
    clearTimeout(room.autoTimer);
    clearTimeout(room.deleteTimer);
    for (const p of room.players) tokenRoom.delete(p.token);
    rooms.delete(room.code);
    return;
  }
  removeRoomLater(room);
  broadcast(room);
}

io.on('connection', (socket) => {
  let token = socket.handshake.auth?.token;
  if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/.test(token)) token = crypto.randomUUID();
  socket.data.token = token;
  const myId = publicId(token);
  socket.emit('welcome', { token, playerId: myId });

  // 새로고침/재접속 시 이전 방으로 복귀
  const prevRoom = rooms.get(tokenRoom.get(token));
  const prevPlayer = prevRoom?.players.find((p) => p.token === token);
  if (prevRoom && prevPlayer) {
    attach(socket, prevRoom, prevPlayer);
    broadcast(prevRoom);
  }

  const fail = (msg) => socket.emit('error_msg', msg);
  const ctx = () => {
    const room = rooms.get(socket.data.code);
    const player = room?.players.find((p) => p.token === token);
    return { room, player };
  };
  const on = (event, fn) =>
    socket.on(event, (data) => {
      try {
        fn(data ?? {});
      } catch (e) {
        fail(e.message || '오류가 발생했습니다.');
      }
    });

  on('create', ({ name }) => {
    name = cleanName(name);
    if (!name) return fail('이름을 입력하세요.');
    leaveRoom(socket);
    const room = { code: newCode(), hostId: myId, mode: 'solo', augment: false, untilLast: false, pieceCount: 4, teamCount: 2, players: [], chat: [], game: null };
    const player = { id: myId, token, name, color: COLORS[0], team: 0 };
    room.players.push(player);
    rooms.set(room.code, room);
    tokenRoom.set(token, room.code);
    attach(socket, room, player);
    broadcast(room);
  });

  on('join', ({ code, name }) => {
    name = cleanName(name);
    code = String(code ?? '').trim().toUpperCase();
    if (!name) return fail('이름을 입력하세요.');
    const room = rooms.get(code);
    if (!room) return fail('방을 찾을 수 없습니다.');
    let player = room.players.find((p) => p.token === token);
    if (!player) {
      if (room.game && room.game.phase !== 'over') return fail('이미 게임이 진행 중입니다.');
      if (room.players.filter((p) => !p.left).length >= MAX_PLAYERS) return fail(`방이 가득 찼습니다. (최대 ${MAX_PLAYERS}명)`);
      if (room.players.some((p) => p.name === name)) return fail('같은 이름이 이미 있습니다.');
      if (socket.data.code !== code) leaveRoom(socket);
      player = { id: myId, token, name, color: pickColor(room), team: smallerTeam(room) };
      room.players.push(player);
      tokenRoom.set(token, code);
    }
    attach(socket, room, player);
    broadcast(room);
  });

  on('leave', () => {
    leaveRoom(socket);
    socket.emit('room', null);
  });

  on('settings', ({ pieceCount, mode, augment, untilLast, teamCount }) => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 바꿀 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    if (pieceCount !== undefined) {
      const n = Number(pieceCount);
      if ([2, 3, 4].includes(n)) room.pieceCount = n;
    }
    if (typeof augment === 'boolean') room.augment = augment;
    if (typeof untilLast === 'boolean') room.untilLast = untilLast;
    const nextMode = mode === 'solo' || mode === 'team' ? mode : room.mode;
    const nextTeams = [2, 3].includes(Number(teamCount)) ? Number(teamCount) : room.teamCount ?? 2;
    if (nextMode !== room.mode || nextTeams !== (room.teamCount ?? 2)) {
      room.mode = nextMode;
      room.teamCount = nextTeams;
      // 팀전으로 바꾸거나 팀 수를 바꾸면 들어온 순서대로 번갈아 배정
      if (nextMode === 'team') room.players.forEach((p, i) => (p.team = i % nextTeams));
    }
    broadcast(room);
  });

  on('team', ({ playerId }) => {
    const { room, player } = ctx();
    if (!room || !player || room.mode !== 'team') return;
    if (room.game && room.game.phase !== 'over') return;
    const target = room.players.find((p) => p.id === (playerId ?? myId));
    if (!target) return;
    if (target !== player && room.hostId !== myId) return fail('다른 사람의 팀은 방장만 바꿀 수 있습니다.');
    target.team = (target.team + 1) % (room.teamCount ?? 2);
    broadcast(room);
  });

  on('start', () => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 시작할 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    room.players = room.players.filter((p) => !p.left);
    if (room.players.length < 2) return fail('2명 이상 모여야 시작할 수 있습니다.');
    if (room.mode === 'team') {
      const problem = teamProblem(room);
      if (problem) return fail(problem);
    }
    const { players, sideNames } = lineup(room);
    room.game = new Game(players, room.pieceCount, { sideNames, augments: room.augment, untilLast: room.untilLast, teamMode: room.mode === 'team' });
    room.gameNo = (room.gameNo ?? 0) + 1;
    room.chat = []; // 새 판은 깨끗한 채팅창으로
    room.draftDeadline = null;
    room.turnKey = null;
    broadcast(room);
  });

  on('throw', () => {
    const { room } = ctx();
    if (!room?.game) return;
    room.game.throw(myId);
    broadcast(room);
  });

  on('move', ({ resultIndex, from }) => {
    const { room } = ctx();
    if (!room?.game) return;
    if (!Number.isInteger(resultIndex) || !Number.isInteger(from)) return fail('잘못된 요청입니다.');
    room.game.move(myId, resultIndex, from);
    broadcast(room);
  });

  on('pick', ({ augId }) => {
    const { room } = ctx();
    if (!room?.game) return;
    room.game.pick(myId, String(augId));
    broadcast(room);
  });

  on('ability', ({ augId, choice }) => {
    const { room } = ctx();
    if (!room?.game) return;
    room.game.useAbility(myId, String(augId), choice);
    broadcast(room);
  });

  on('chat', ({ text }) => {
    const { room, player } = ctx();
    if (!room || !player) return;
    text = String(text ?? '').trim().slice(0, 200);
    if (!text) return;
    room.chat.push({ t: Date.now(), from: player.id, name: player.name, text });
    if (room.chat.length > 100) room.chat.shift();
    broadcast(room);
  });

  socket.on('disconnect', () => {
    const { room, player } = ctx();
    if (!room || !player || player.socketId !== socket.id) return;
    player.connected = false;
    player.awaySince = Date.now();
    // 30초 안에 돌아오지 않으면 퇴장 (그동안 차례는 자동 진행)
    clearTimeout(player.kickTimer);
    player.kickAt = Date.now() + KICK_MS;
    player.kickTimer = setTimeout(() => {
      if (player.connected || rooms.get(room.code) !== room || !room.players.includes(player)) return;
      if (room.game && room.game.phase !== 'over') room.game.say(`⏱ ${player.name} 님이 30초 동안 돌아오지 않았습니다.`);
      kickPlayer(room, player);
    }, KICK_MS);
    if (room.hostId === player.id) {
      const next = room.players.find((p) => p.connected);
      if (next) room.hostId = next.id;
    }
    removeRoomLater(room);
    broadcast(room);
  });
});

server.listen(PORT, () => {
  console.log(`윷놀이 서버 실행 중: http://localhost:${PORT}`);
});


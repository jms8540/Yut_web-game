'use strict';

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./game');

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 4;
const COLORS = ['red', 'blue', 'yellow', 'green'];
const TEAMS = [
  { side: 'team0', name: '홍팀', color: 'red' },
  { side: 'team1', name: '청팀', color: 'blue' },
];
const AWAY_GRACE_MS = 10_000; // 접속이 끊긴 플레이어 차례를 자동 진행하기 전 대기 시간
const AUTO_STEP_MS = 1_200;
const TURN_MS = 10_000; // 차례마다 던지기/이동 제한 시간
const DRAFT_MS = 20_000; // 증강 고르기 제한 시간
const EMPTY_ROOM_TTL_MS = 2 * 60_000;

const app = express();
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
    augment: room.augment,
    gameNo: room.gameNo ?? 0,
    deadlineIn: room.deadline ? Math.max(0, room.deadline - Date.now()) : null,
    turnMs: room.game?.phase === 'draft' ? DRAFT_MS : TURN_MS,
    untilLast: room.untilLast,
    teams: TEAMS.map(({ name, color }) => ({ name, color })),
    pieceCount: room.pieceCount,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: colorOf(room, p),
      team: p.team,
      connected: p.connected,
      left: p.left,
    })),
    chat: room.chat.slice(-50),
    game,
  };
}

/** 인원이 적은 팀 번호 */
function smallerTeam(room) {
  const n0 = room.players.filter((p) => p.team === 0).length;
  const n1 = room.players.filter((p) => p.team === 1).length;
  return n1 < n0 ? 1 : 0;
}

/** 시작 순서와 편 정보. 팀전은 홍1 → 청1 → 홍2 → 청2 */
function lineup(room) {
  if (room.mode !== 'team') return { players: room.players.map((p) => ({ id: p.id, name: p.name })), sideNames: {} };
  const t0 = room.players.filter((p) => p.team === 0);
  const t1 = room.players.filter((p) => p.team === 1);
  if (t0.length !== 2 || t1.length !== 2) throw new Error('팀전은 2명씩 두 팀이 맞아야 시작할 수 있습니다.');
  const players = [t0[0], t1[0], t0[1], t1[1]].map((p) => ({ id: p.id, name: p.name, side: TEAMS[p.team].side }));
  const sideNames = Object.fromEntries(TEAMS.map((t) => [t.side, t.name]));
  return { players, sideNames };
}

function broadcast(room) {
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
  const token = socket.data.token;
  const player = room.players.find((p) => p.token === token);
  tokenRoom.delete(token);
  if (!player) return;
  const inGame = room.game && room.game.phase !== 'over';
  if (inGame) {
    // 게임 중 퇴장: 자리는 남기고 자동 진행
    player.connected = false;
    player.left = true;
    player.awaySince = Date.now();
    player.token = `left:${crypto.randomUUID()}`;
  } else {
    room.players = room.players.filter((p) => p !== player);
  }
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected);
    if (next) room.hostId = next.id;
  }
  if (!room.players.some((p) => p.connected)) {
    clearTimeout(room.autoTimer);
    clearTimeout(room.deleteTimer);
    for (const p of room.players) tokenRoom.delete(p.token);
    rooms.delete(room.code);
    return;
  }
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
    const room = { code: newCode(), hostId: myId, mode: 'solo', augment: false, untilLast: false, pieceCount: 4, players: [], chat: [], game: null };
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
      if (room.players.length >= MAX_PLAYERS) return fail('방이 가득 찼습니다. (최대 4명)');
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

  on('settings', ({ pieceCount, mode, augment, untilLast }) => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 바꿀 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    if (pieceCount !== undefined) {
      const n = Number(pieceCount);
      if ([2, 3, 4].includes(n)) room.pieceCount = n;
    }
    if (typeof augment === 'boolean') room.augment = augment;
    if (typeof untilLast === 'boolean') room.untilLast = untilLast;
    if ((mode === 'solo' || mode === 'team') && mode !== room.mode) {
      room.mode = mode;
      // 팀전으로 바꾸면 들어온 순서대로 번갈아 배정
      if (mode === 'team') room.players.forEach((p, i) => (p.team = i % 2));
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
    target.team = 1 - target.team;
    broadcast(room);
  });

  on('start', () => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 시작할 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    room.players = room.players.filter((p) => !p.left);
    if (room.players.length < 2) return fail('2명 이상 모여야 시작할 수 있습니다.');
    const { players, sideNames } = lineup(room);
    room.game = new Game(players, room.pieceCount, { sideNames, augments: room.augment, untilLast: room.untilLast });
    room.gameNo = (room.gameNo ?? 0) + 1;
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


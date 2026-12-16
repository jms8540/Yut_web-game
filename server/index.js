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
const AWAY_GRACE_MS = 10_000; // 접속이 끊긴 플레이어 차례를 자동 진행하기 전 대기 시간
const AUTO_STEP_MS = 1_200;
const EMPTY_ROOM_TTL_MS = 10 * 60_000;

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

function view(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    pieceCount: room.pieceCount,
    players: room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, connected: p.connected, left: p.left })),
    chat: room.chat.slice(-50),
    game: room.game ? room.game.toJSON() : null,
  };
}

function broadcast(room) {
  io.to(room.code).emit('room', view(room));
  scheduleAuto(room);
}

function scheduleAuto(room) {
  clearTimeout(room.autoTimer);
  const g = room.game;
  if (!g || g.phase === 'over') return;
  const p = room.players.find((x) => x.id === g.current);
  if (!p || p.connected) return;
  const waited = Date.now() - (p.awaySince ?? 0);
  const delay = p.left ? AUTO_STEP_MS : Math.max(AUTO_STEP_MS, AWAY_GRACE_MS - waited);
  room.autoTimer = setTimeout(() => {
    try {
      room.game.autoStep();
    } catch (e) {
      console.error('autoStep 실패', e);
      return;
    }
    broadcast(room);
  }, delay);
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
    const room = { code: newCode(), hostId: myId, pieceCount: 4, players: [], chat: [], game: null };
    const player = { id: myId, token, name, color: COLORS[0] };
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
      player = { id: myId, token, name, color: pickColor(room) };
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

  on('settings', ({ pieceCount }) => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 바꿀 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    const n = Number(pieceCount);
    if (![2, 3, 4].includes(n)) return;
    room.pieceCount = n;
    broadcast(room);
  });

  on('start', () => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return fail('방장만 시작할 수 있습니다.');
    if (room.game && room.game.phase !== 'over') return;
    room.players = room.players.filter((p) => !p.left);
    if (room.players.length < 2) return fail('2명 이상 모여야 시작할 수 있습니다.');
    room.game = new Game(room.players, room.pieceCount);
    broadcast(room);
  });

  on('lobby', () => {
    const { room } = ctx();
    if (!room || room.hostId !== myId) return;
    if (room.game?.phase !== 'over') return;
    room.game = null;
    room.players = room.players.filter((p) => !p.left);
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


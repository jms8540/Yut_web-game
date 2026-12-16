/* 윷놀이 클라이언트 */
(function () {
  const $ = (s) => document.querySelector(s);
  const HOME = -1;
  const DONE = 99;
  const RN = { '-1': '빽도', 1: '도', 2: '개', 3: '걸', 4: '윷', 5: '모' };
  const COLOR = { red: '#ff5a5f', blue: '#3d6bff', yellow: '#ffc21a', green: '#17c48a' };
  const { POS, build, el } = window.Board;

  const socket = io({ auth: { token: localStorage.getItem('yut_token') || '' } });

  let me = null;
  let room = null;
  let selResult = 0;
  let selFrom = null;
  let seenThrow = 0;
  let seenMove = 0;
  let boardBuilt = false;
  let animating = null;

  // ---------- 공통 ----------
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id);
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }
  const player = (id) => room?.players.find((p) => p.id === id);
  const nameOf = (id) => player(id)?.name ?? '?';

  socket.on('welcome', ({ token, playerId }) => {
    localStorage.setItem('yut_token', token);
    me = playerId;
  });
  socket.on('error_msg', toast);
  socket.on('room', (r) => {
    room = r;
    if (r) history.replaceState(null, '', `?room=${r.code}`);
    render();
  });
  socket.on('disconnect', () => toast('연결이 끊겼습니다. 다시 연결 중…'));

  // ---------- 첫 화면 ----------
  const nameInput = $('#name');
  nameInput.value = localStorage.getItem('yut_name') || '';
  const urlCode = new URLSearchParams(location.search).get('room');
  if (urlCode) $('#code').value = urlCode.toUpperCase();

  function getName() {
    const n = nameInput.value.trim();
    if (!n) {
      toast('이름을 먼저 적어 주세요.');
      nameInput.focus();
      return null;
    }
    localStorage.setItem('yut_name', n);
    return n;
  }
  $('#btn-create').onclick = () => {
    const name = getName();
    if (name) socket.emit('create', { name });
  };
  const join = () => {
    const name = getName();
    const code = $('#code').value.trim().toUpperCase();
    if (!name) return;
    if (code.length !== 4) return toast('방 번호 4자리를 입력하세요.');
    socket.emit('join', { name, code });
  };
  $('#btn-join').onclick = join;
  $('#code').addEventListener('keydown', (e) => e.key === 'Enter' && join());
  nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && ($('#code').value ? join() : $('#btn-create').click()));

  // ---------- 대기실 ----------
  $('#btn-copy').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('초대 링크를 복사했습니다.');
    } catch {
      prompt('이 링크를 친구에게 보내세요', url);
    }
  };
  const leave = () => {
    socket.emit('leave');
    history.replaceState(null, '', location.pathname);
  };
  $('#btn-leave').onclick = leave;
  $('#btn-quit').onclick = () => confirm('판에서 나가면 남은 차례는 자동으로 진행됩니다. 나갈까요?') && leave();
  $('#btn-start').onclick = () => socket.emit('start');
  $('#btn-again').onclick = () => socket.emit('lobby');

  function renderRoom() {
    show('screen-room');
    const isHost = room.hostId === me;
    $('#room-code').textContent = room.code;
    const team = room.mode === 'team';
    const ul = $('#room-players');
    ul.innerHTML = '';
    const row = (p) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="chip"></span><span class="pname"></span><span class="tags"></span>';
      li.querySelector('.chip').style.background = COLOR[p.color];
      li.querySelector('.pname').textContent = p.name;
      const tags = [];
      if (p.id === room.hostId) tags.push('방장');
      if (p.id === me) tags.push('나');
      if (!p.connected) tags.push('연결 끊김');
      li.querySelector('.tags').textContent = tags.join(' · ');
      if (team && (p.id === me || isHost)) {
        const b = document.createElement('button');
        b.className = 'swap';
        b.textContent = '⇄ 팀 바꾸기';
        b.title = `${room.teams[1 - p.team].name}으로 옮기기`;
        b.onclick = () => socket.emit('team', { playerId: p.id });
        li.appendChild(b);
      }
      return li;
    };
    const empty = () => {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '빈 자리';
      return li;
    };
    if (team) {
      room.teams.forEach((t, ti) => {
        const members = room.players.filter((p) => p.team === ti);
        const head = document.createElement('li');
        head.className = 'team-head' + (members.length > 2 ? ' over' : '');
        head.style.setProperty('--c', COLOR[t.color]);
        head.textContent = `${t.name} ${members.length}/2`;
        ul.appendChild(head);
        members.forEach((p) => ul.appendChild(row(p)));
        for (let i = members.length; i < 2; i++) ul.appendChild(empty());
      });
    } else {
      for (let i = 0; i < 4; i++) ul.appendChild(room.players[i] ? row(room.players[i]) : empty());
    }

    const modeSeg = $('#mode');
    modeSeg.innerHTML = '';
    for (const [m, label] of [['solo', '개인전'], ['team', '팀전 2:2']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = m === room.mode ? 'on' : '';
      b.disabled = !isHost;
      b.onclick = () => socket.emit('settings', { mode: m });
      modeSeg.appendChild(b);
    }
    const seg = $('#piece-count');
    seg.innerHTML = '';
    for (const n of [2, 3, 4]) {
      const b = document.createElement('button');
      b.textContent = `${n}동`;
      b.className = n === room.pieceCount ? 'on' : '';
      b.disabled = !isHost;
      b.onclick = () => socket.emit('settings', { pieceCount: n });
      seg.appendChild(b);
    }
    const balanced = !team || [0, 1].every((ti) => room.players.filter((p) => p.team === ti).length === 2);
    const enough = team ? room.players.length === 4 : room.players.length >= 2;
    $('#btn-start').disabled = !isHost || !enough || !balanced;
    $('#room-hint').textContent = !enough
      ? team
        ? `팀전은 4명이 필요해요. (${room.players.length}/4) 방 번호나 초대 링크를 알려 주세요.`
        : '함께할 사람을 기다리는 중… 방 번호나 초대 링크를 알려 주세요.'
      : !balanced
        ? '팀을 2명씩 맞춰 주세요.'
        : isHost
        ? '모두 모였으면 판을 시작하세요.'
        : '방장이 판을 시작하기를 기다리는 중…';
  }

  // ---------- 게임 ----------
  const svg = $('#board');

  function legalFor(ri) {
    return (room.game.legalMoves || []).filter((m) => m.resultIndex === ri);
  }

  function renderGame() {
    show('screen-game');
    if (!boardBuilt) {
      build(svg);
      boardBuilt = true;
    }
    const g = room.game;
    const myTurn = g.current === me;
    const myMove = myTurn && g.phase === 'move';

    if (selResult >= g.pending.length) selResult = 0;
    if (!myMove) selFrom = null;
    const legal = myMove ? legalFor(selResult) : [];
    if (selFrom !== null && !legal.some((m) => m.from === selFrom)) selFrom = null;
    if (myMove && selFrom === null && legal.length === 1) selFrom = legal[0].from;

    renderPlayers(g, legal);
    renderThrow(g, myTurn);
    renderPieces(g, legal);
    renderTargets(g, legal);
    renderFeed();

    if (g.phase === 'over') {
      $('#win').classList.remove('hidden');
      const teamGame = g.sides.length < g.order.length;
      $('#win-text').textContent = g.winners.includes(me)
        ? teamGame ? '우리 팀 승리!' : '이겼습니다!'
        : `${g.sideNames[g.winner]} 승리`;
      $('#btn-again').classList.toggle('hidden', room.hostId !== me);
    } else {
      $('#win').classList.add('hidden');
    }
  }

  function renderPlayers(g, legal) {
    const box = $('#players');
    box.innerHTML = '';
    const mySide = g.sideOf[me];
    const status = (p) => (!p.connected ? (p.left ? '나감 · 자동' : '연결 끊김') : '');
    for (const sid of g.sides) {
      const members = g.order.filter((id) => g.sideOf[id] === sid);
      const teamSide = members.length > 1;
      const ps = g.pieces[sid];
      const home = ps.filter((x) => x === HOME).length;
      const done = ps.filter((x) => x === DONE).length;
      const card = document.createElement('div');
      card.className = 'pcard' + (g.side === sid && g.phase !== 'over' ? ' turn' : '') + (sid === mySide ? ' me' : '');
      card.style.setProperty('--c', COLOR[g.sideColors[sid]]);
      card.innerHTML = `
        <div class="ptop"><span class="chip"></span><span class="pname"></span><span class="pstat"></span></div>
        <div class="members"></div>
        <div class="tray"></div>`;
      if (teamSide) {
        card.querySelector('.pname').textContent = g.sideNames[sid] + (sid === mySide ? ' (우리 팀)' : '');
        const mbox = card.querySelector('.members');
        for (const id of members) {
          const p = player(id) || { name: '?' };
          const m = document.createElement('span');
          m.className = 'member' + (g.current === id && g.phase !== 'over' ? ' now' : '');
          m.textContent = p.name + (id === me ? '(나)' : '') + (status(p) ? ` · ${status(p)}` : '');
          mbox.appendChild(m);
        }
      } else {
        const p = player(members[0]) || { name: '?' };
        card.querySelector('.pname').textContent = p.name + (members[0] === me ? ' (나)' : '');
        card.querySelector('.pstat').textContent = status(p);
        card.querySelector('.members').remove();
      }
      const tray = card.querySelector('.tray');
      const homeMovable = sid === mySide && legal.some((m) => m.from === HOME);
      for (let i = 0; i < home; i++) {
        const t = document.createElement('button');
        t.className = 'htoken';
        if (homeMovable && i === 0) {
          t.classList.add('movable');
          if (selFrom === HOME) t.classList.add('selected');
          t.onclick = () => pick(HOME);
          t.title = '새 말 내보내기';
        } else t.disabled = true;
        tray.appendChild(t);
      }
      for (let i = 0; i < done; i++) {
        const t = document.createElement('span');
        t.className = 'htoken done';
        t.title = '완주';
        tray.appendChild(t);
      }
      box.appendChild(card);
    }
  }

  function renderThrow(g, myTurn) {
    const lt = g.lastThrow;
    const sticks = $('#sticks');
    const fresh = lt && lt.seq !== seenThrow;
    if (!sticks.children.length || fresh) {
      sticks.innerHTML = '';
      const arr = lt ? lt.sticks : [true, false, true, false];
      arr.forEach((flat, i) => {
        const s = document.createElement('div');
        s.className = 'stick ' + (flat ? 'flat' : 'round') + (i === 0 ? ' marked' : '');
        if (fresh) {
          s.classList.add('toss');
          s.style.animationDelay = `${i * 60}ms`;
        }
        sticks.appendChild(s);
      });
    }
    if (fresh) {
      seenThrow = lt.seq;
      const who = lt.by === me ? '' : `${nameOf(lt.by)} · `;
      banner(who + RN[lt.result] + (lt.result >= 4 ? '!' : ''), lt.result >= 4 || lt.result < 0);
    }

    const cur = nameOf(g.current);
    const teamGame = g.sides.length < g.order.length;
    let msg;
    if (g.phase === 'over') msg = '판이 끝났습니다.';
    else if (!myTurn && teamGame && g.side === g.sideOf[me]) msg = `팀원 ${cur} 님 차례`;
    else if (!myTurn && teamGame) msg = `${g.sideNames[g.side]} · ${cur} 님 차례`;
    else if (!myTurn) msg = `${cur} 님 차례`;
    else if (g.phase === 'throw') msg = g.pending.length ? '한 번 더 던지세요!' : '내 차례 — 윷을 던지세요';
    else msg = selFrom === null ? '움직일 말을 고르세요' : '갈 곳을 누르세요';
    $('#turn-msg').textContent = msg;

    const pend = $('#pending');
    pend.innerHTML = '';
    g.pending.forEach((r, i) => {
      const b = document.createElement('button');
      b.className = 'rchip' + (r < 0 ? ' back' : r >= 4 ? ' bonus' : '');
      b.textContent = RN[r];
      const canPick = myTurn && g.phase === 'move';
      if (canPick && i === selResult) b.classList.add('on');
      b.disabled = !canPick;
      b.onclick = () => {
        selResult = i;
        selFrom = null;
        render();
      };
      pend.appendChild(b);
    });

    $('#btn-throw').disabled = !(myTurn && g.phase === 'throw');
  }

  function token(color, count) {
    const g = el('g', { class: 'token' });
    el('ellipse', { cx: 2, cy: 6, rx: 20, ry: 16, class: 'shadow' }, g);
    el('circle', { r: 20, fill: COLOR[color], class: 'body' }, g);
    el('circle', { r: 12, class: 'ring' }, g);
    if (count > 1) {
      el('circle', { cx: 16, cy: -16, r: 11, class: 'badge' }, g);
      el('text', { x: 16, y: -12, class: 'badge-t' }, g).textContent = count;
    }
    return g;
  }
  const at = (n) => `translate(${POS[n][0]}px, ${POS[n][1]}px)`;

  function renderPieces(g, legal) {
    const layer = $('#layer-pieces');
    layer.innerHTML = '';
    const lm = g.lastMove;
    const freshMove = lm && lm.seq !== seenMove;
    let mover = null;
    for (const sid of g.sides) {
      const color = g.sideColors[sid];
      const counts = {};
      for (const pos of g.pieces[sid]) if (pos !== HOME && pos !== DONE) counts[pos] = (counts[pos] || 0) + 1;
      for (const [posStr, n] of Object.entries(counts)) {
        const pos = Number(posStr);
        const t = token(color, n);
        t.style.transform = at(pos);
        t.dataset.from = pos;
        if (legal.some((m) => m.from === pos)) {
          t.classList.add('movable');
          if (selFrom === pos) t.classList.add('selected');
        }
        if (freshMove && sid === lm.side && pos === lm.dest) mover = t;
        layer.appendChild(t);
      }
    }
    if (freshMove) {
      seenMove = lm.seq;
      if (lm.captured) banner(`잡았다!`, true);
      else if (lm.dest === DONE) banner('완주!', false);
      if (mover) animateAlong(mover, lm);
    }
  }

  function animateAlong(t, lm) {
    clearInterval(animating);
    const steps = lm.path.filter((n) => n !== DONE);
    if (steps.length <= 1 && lm.from === HOME) return;
    const start = lm.from === HOME ? null : lm.from;
    t.classList.add('moving');
    t.style.transition = 'none';
    t.style.transform = start === null ? `${at(0)} scale(0.2)` : at(start);
    t.getBoundingClientRect();
    t.style.transition = '';
    let i = 0;
    const tick = () => {
      if (i >= steps.length) {
        clearInterval(animating);
        t.classList.remove('moving');
        return;
      }
      t.style.transform = at(steps[i++]);
    };
    tick();
    animating = setInterval(tick, 170);
  }

  function renderTargets(g, legal) {
    const tl = $('#layer-targets');
    const pl = $('#layer-path');
    tl.innerHTML = '';
    pl.innerHTML = '';
    if (selFrom === null) return;
    const m = legal.find((x) => x.from === selFrom);
    if (!m) return;
    m.path.slice(0, -1).forEach((n) => {
      el('circle', { cx: POS[n][0], cy: POS[n][1], r: 6, class: 'path-dot' }, pl);
    });
    const [x, y] = POS[m.dest];
    const tg = el('g', { class: 'target', transform: `translate(${x} ${y})`, 'data-target': '1' }, tl);
    el('circle', { r: m.dest === DONE ? 26 : 28, class: 'target-ring' }, tg);
    if (m.dest === DONE) el('text', { y: 6, class: 'target-t' }, tg).textContent = '나기';
    else if (m.captures) el('text', { y: -36, class: 'target-t warn' }, tg).textContent = '잡기!';
    else if (m.joins) el('text', { y: -36, class: 'target-t' }, tg).textContent = '업기';
  }

  function pick(from) {
    if (selFrom === from) return doMove();
    selFrom = from;
    render();
  }

  function doMove() {
    if (selFrom === null) return;
    socket.emit('move', { resultIndex: selResult, from: selFrom });
    selFrom = null;
  }

  function onBoardClick(e) {
    if (!room?.game) return;
    if (e.target.closest('[data-target]')) return doMove();
    const t = e.target.closest('.token.movable');
    if (t) return pick(Number(t.dataset.from));
    if (selFrom !== null) {
      selFrom = null;
      render();
    }
  }

  svg.addEventListener('click', onBoardClick);
  $('#btn-throw').onclick = () => {
    $('#btn-throw').disabled = true;
    socket.emit('throw');
  };
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space' && !$('#btn-throw').disabled && room?.game) {
      e.preventDefault();
      $('#btn-throw').click();
    }
  });

  let bannerTimer;
  function banner(text, loud) {
    const b = $('#banner');
    b.textContent = text;
    b.className = 'banner show' + (loud ? ' loud' : '');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => (b.className = 'banner'), 1100);
  }

  // ---------- 소식/채팅 ----------
  function renderFeed() {
    const feed = $('#feed');
    const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    const items = [
      ...(room.game?.log || []).map((x) => ({ ...x, kind: 'log' })),
      ...room.chat.map((x) => ({ ...x, kind: 'chat' })),
    ].sort((a, b) => a.t - b.t).slice(-80);
    feed.innerHTML = '';
    for (const it of items) {
      const d = document.createElement('div');
      d.className = 'fitem ' + it.kind;
      if (it.kind === 'chat') {
        const n = document.createElement('b');
        n.textContent = it.name;
        n.style.color = COLOR[player(it.from)?.color] || 'inherit';
        d.append(n, document.createTextNode(' ' + it.text));
      } else d.textContent = it.text;
      feed.appendChild(d);
    }
    if (nearBottom) feed.scrollTop = feed.scrollHeight;
  }
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chat-input');
    const text = inp.value.trim();
    if (text) socket.emit('chat', { text });
    inp.value = '';
  });

  // ---------- 진입 ----------
  function render() {
    if (!room) {
      show('screen-home');
      boardBuilt = false;
      return;
    }
    if (!room.game) {
      seenThrow = seenMove = 0;
      $('#sticks').innerHTML = '';
      return renderRoom();
    }
    renderGame();
  }
  render();
})();

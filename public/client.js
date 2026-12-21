/* 윷놀이 클라이언트 */
(function () {
  const $ = (s) => document.querySelector(s);
  const HOME = -1;
  const DONE = 99;
  const RN = { '-1': '빽도', 1: '도', 2: '개', 3: '걸', 4: '윷', 5: '모' };
  const COLOR = { red: '#ff5a5f', blue: '#3d6bff', yellow: '#ffc21a', green: '#17c48a', purple: '#a45cf0', orange: '#ff8a2b' };
  const { POS, build, el } = window.Board;

  const socket = io({ auth: { token: localStorage.getItem('yut_token') || '' } });

  let me = null;
  let room = null;
  let selFrom = null; // 고른 말 위치 (끗수는 실루엣을 눌러 고른다)
  let seenThrow = 0;
  let seenMove = 0;
  let seenRank = 0;
  let lastGameNo = null;
  let dismissedGameNo = null; // 결과를 보고 대기실로 돌아간 판 번호 (나만)
  let deadline = null; // 이번 차례 제한 시간 (내 시계 기준)
  const MEDAL = ['🥇', '🥈', '🥉'];
  let boardBuilt = false;
  let animating = null;
  let overPlayed = false;
  let wasMyThrow = false;

  // ---------- 공통 ----------
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id);
    // 증강 도감 버튼은 홈·대기실에선 항상, 일반전 판이 시작되면 숨김
    const hideHelp = !!(room?.game && !room.game.augMode);
    $('#btn-help').classList.toggle('hidden', hideHelp);
    if (hideHelp) $('#help').classList.add('hidden');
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
    deadline = r && r.deadlineIn != null ? Date.now() + r.deadlineIn : null;
    // 연결이 끊긴 사람의 퇴장 시각 (내 시계 기준)
    if (r) for (const p of r.players) p.kickAt = p.kickIn != null ? Date.now() + p.kickIn : null;
    if (r) history.replaceState(null, '', `?room=${r.code}`);
    render();
  });
  socket.on('disconnect', () => toast('연결이 끊겼습니다. 다시 연결 중…'));

  // ---------- 첫 화면 ----------
  const nameInput = $('#name');
  nameInput.value = localStorage.getItem('yut_name') || '';
  const urlCode = new URLSearchParams(location.search).get('room');
  if (urlCode) $('#code').value = urlCode.toUpperCase();
  // 방 번호 칸의 ✕: 누르면 한 번에 지움 (글자가 있을 때만 보임)
  const codeInput = $('#code');
  const codeClear = $('#code-clear');
  const syncCodeClear = () => codeClear.classList.toggle('hidden', !codeInput.value);
  codeInput.addEventListener('input', syncCodeClear);
  codeClear.onclick = () => { codeInput.value = ''; syncCodeClear(); codeInput.focus(); };
  syncCodeClear();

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
  // 방 번호를 누르면 번호만 복사
  $('#room-code').onclick = async () => {
    const code = room?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast(`방 번호를 복사했습니다: ${code}`);
    } catch {
      prompt('방 번호', code);
    }
  };
  const leave = () => {
    socket.emit('leave');
    history.replaceState(null, '', location.pathname);
  };
  $('#btn-leave').onclick = leave;
  $('#btn-quit').onclick = () => confirm('판에서 나가면 기권 처리되고 다시 들어올 수 없습니다. 나갈까요?') && leave();
  $('#btn-start').onclick = () => socket.emit('start');
  // 결과 화면: 누구나 대기실로 돌아가거나 방을 나갈 수 있다
  $('#btn-again').onclick = () => {
    dismissedGameNo = room.gameNo;
    render();
  };
  $('#btn-exit').onclick = leave;

  function renderRoom() {
    show('screen-room');
    const roster = room.players.filter((p) => !p.left);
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
      li.querySelector('.tags').textContent = [...tags, ...(p.connected ? [] : [kickText(p.kickAt)])].join(' · ');
      if (!p.connected && p.kickAt) {
        li.querySelector('.tags').dataset.kickAt = p.kickAt;
        li.querySelector('.tags').dataset.label = tags.length ? tags.join(' · ') + ' · ' : '';
      }
      if (team && (p.id === me || isHost)) {
        const b = document.createElement('button');
        b.className = 'swap';
        b.textContent = '⇄ 팀 바꾸기';
        b.title = `${room.teams[(p.team + 1) % room.teams.length].name}으로 옮기기`;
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
        const members = roster.filter((p) => p.team === ti);
        const head = document.createElement('li');
        head.className = 'team-head' + (members.length > 2 ? ' over' : '');
        head.style.setProperty('--c', COLOR[t.color]);
        head.textContent = `${t.name} ${members.length}/2`;
        ul.appendChild(head);
        members.forEach((p) => ul.appendChild(row(p)));
        for (let i = members.length; i < 2; i++) ul.appendChild(empty());
      });
    } else {
      for (let i = 0; i < (room.maxPlayers ?? 4); i++) ul.appendChild(roster[i] ? row(roster[i]) : empty());
    }

    const ruleSeg = $('#rule');
    ruleSeg.innerHTML = '';
    for (const [v, label] of [[false, '기본'], [true, '✨ 증강전']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = v === !!room.augment ? 'on' : '';
      b.disabled = !isHost;
      b.onclick = () => socket.emit('settings', { augment: v });
      ruleSeg.appendChild(b);
    }
    const finSeg = $('#finish');
    finSeg.innerHTML = '';
    for (const [v, label] of [[false, '1등 나오면 끝'], [true, '🐢 꼴등까지']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = v === !!room.untilLast ? 'on' : '';
      b.disabled = !isHost;
      b.onclick = () => socket.emit('settings', { untilLast: v });
      finSeg.appendChild(b);
    }
    const modeSeg = $('#mode');
    modeSeg.innerHTML = '';
    for (const [m, tc, label] of [['solo', 2, '개인전'], ['team', 2, '팀전 2:2'], ['team', 3, '팀전 2:2:2']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = m === room.mode && (m === 'solo' || tc === room.teamCount) ? 'on' : '';
      b.disabled = !isHost;
      b.onclick = () => socket.emit('settings', m === 'solo' ? { mode: m } : { mode: m, teamCount: tc });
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
    const need = room.teams.length * 2;
    const over = team && roster.length > need;
    // 2:2는 4명이 꽉 차야 하고, 2:2:2는 팀마다 1~2명이면 된다 (1:1:1, 2:1:1, 2:2:1도 가능)
    const flexible = team && room.teams.length === 3;
    const sizes = room.teams.map((_, ti) => roster.filter((p) => p.team === ti).length);
    const balanced = !team || (flexible ? sizes.every((n) => n >= 1 && n <= 2) : sizes.every((n) => n === 2));
    const minNeed = flexible ? room.teams.length : need;
    const enough = team ? roster.length >= minNeed && roster.length <= need : roster.length >= 2;
    const uneven = flexible && balanced && sizes.some((n) => n === 1) && sizes.some((n) => n === 2);
    $('#btn-start').disabled = !isHost || !enough || !balanced;
    $('#room-hint').textContent = over
      ? `${need === 4 ? '2:2' : '2:2:2'}는 ${need}명까지예요. 인원을 줄이거나 ${need === 4 ? '2:2:2 · 개인전' : '개인전'}으로 바꿔 주세요. (지금 ${roster.length}명)`
      : !enough
      ? team
        ? flexible
          ? `2:2:2는 팀마다 1명 이상, ${minNeed}명부터 시작할 수 있어요. (${roster.length}/${minNeed})`
          : `팀전은 ${need}명이 필요해요. (${roster.length}/${need}) 방 번호나 초대 링크를 알려 주세요.`
        : '함께할 사람을 기다리는 중… 방 번호나 초대 링크를 알려 주세요.'
      : !balanced
        ? flexible
          ? '팀마다 1~2명이 되도록 나눠 주세요.'
          : '팀을 2명씩 맞춰 주세요.'
        : uneven && isHost
        ? '혼자인 팀은 그 사람이 매번 던져요. 팀끼리 차례는 똑같이 돌아갑니다.'
        : isHost
        ? room.augment
          ? '증강전: 시작하면 각자 증강 카드를 고르고, 판에는 함정과 좋은 칸이 깔립니다.'
          : '모두 모였으면 판을 시작하세요.'
        : '방장이 판을 시작하기를 기다리는 중…';
    renderFeed($('#room-feed'), false);
  }

  // ---------- 게임 ----------
  const svg = $('#board');

  /** 지금 내가 할 수 있는 이동 전부 (끗수 상관없이) */
  function myLegal() {
    const g = room?.game;
    return g && g.current === me && g.phase === 'move' ? g.legalMoves || [] : [];
  }

  /**
   * 고른 말에서 갈 수 있는 곳들 — 남은 끗수마다 하나씩. 도착 칸이 같으면(윷·윷 등) 하나로 합치고 작은 끗수를 쓴다.
   * 윷·모·추가 던지기로 끗수가 여러 개면 실루엣이 끗수마다 다 보이고, 누르는 곳의 끗수로 간다.
   */
  function targetsFrom(legal, from) {
    const byDest = new Map();
    for (const m of legal) {
      if (m.from !== from) continue;
      const cur = byDest.get(m.dest);
      if (!cur || m.result < cur.result) byDest.set(m.dest, m);
    }
    return [...byDest.values()];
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

    if (!myMove) selFrom = null;
    const legal = myMove ? myLegal() : [];
    if (selFrom !== null && !legal.some((m) => m.from === selFrom)) selFrom = null;
    // 움직일 수 있는 말이 하나뿐이면 바로 골라서 실루엣을 보여 준다
    const froms = [...new Set(legal.map((m) => m.from))];
    if (myMove && selFrom === null && froms.length === 1) selFrom = froms[0];

    renderPlayers(g, legal);
    renderThrow(g, myTurn);
    renderTiles(g);
    if (g.augMode) renderWalls(g);
    renderTurnInfo(g);
    renderPieces(g, legal);
    renderTargets(g, legal);
    renderMyAug(g);
    renderDraft(g);
    renderFeed();
    syncSwipe();
    noteUnread();

    // 꼴등 정하기: 누가 새로 완주하면 알려 준다
    const rk = g.ranking || [];
    if (rk.length > seenRank && g.phase !== 'over') {
      const sid = rk[rk.length - 1];
      banner(`${MEDAL[rk.length - 1] ?? '🏅'} ${g.sideNames[sid]} ${rk.length}등!`, false);
      Sound.play('finish');
    }
    seenRank = rk.length;

    if (g.phase === 'over') {
      if (!overPlayed) Sound.play('win');
      overPlayed = true;
      $('#win').classList.remove('hidden');
      const teamGame = g.teamMode ?? g.sides.length < g.order.length;
      const mySide = g.sideOf[me];
      const rankList = $('#win-rank');
      if (g.untilLast && g.loser) {
        const place = rk.indexOf(mySide) + 1;
        const amLast = mySide === g.loser;
        $('#win-seal').textContent = amLast ? '🐢' : place === 1 ? '勝' : place;
        $('#win-text').textContent = !mySide
          ? `${g.sideNames[g.loser]} 꼴등!`
          : amLast
            ? teamGame ? '우리 팀이 꼴등…' : '꼴등입니다… 🐢'
            : place === 1 ? (teamGame ? '우리 팀 1등!' : '1등!') : `${place}등! 꼴등은 면했다`;
        rankList.innerHTML = '';
        rk.forEach((sid, i) => {
          const li = document.createElement('li');
          const last = sid === g.loser;
          li.className = (last ? 'last' : '') + (sid === mySide ? ' mine' : '');
          li.style.setProperty('--c', COLOR[g.sideColors[sid]]);
          li.innerHTML = '<span class="wr-place"></span><span class="chip"></span><span class="wr-name"></span>';
          li.querySelector('.wr-place').textContent = last ? '🐢 꼴등' : `${MEDAL[i] ?? ''} ${i + 1}등`;
          li.querySelector('.wr-name').textContent = g.sideNames[sid];
          rankList.appendChild(li);
        });
        rankList.classList.remove('hidden');
      } else {
        $('#win-seal').textContent = '勝';
        $('#win-text').textContent = g.winners.includes(me)
          ? teamGame ? '우리 팀 승리!' : '이겼습니다!'
          : `${g.sideNames[g.winner]} 승리`;
        rankList.classList.add('hidden');
      }
    } else {
      $('#win').classList.add('hidden');
      overPlayed = false;
    }
  }

  function renderPlayers(g, legal) {
    const box = $('#players');
    box.classList.toggle('many', g.sides.length >= 5); // 5명 이상이면 카드를 2열로
    box.innerHTML = '';
    const mySide = g.sideOf[me];
    const status = (p) => (!p.connected ? (p.left ? '나감' : kickText(p.kickAt)) : '');
    const forfeited = g.forfeited || [];
    for (const sid of g.sides) {
      const members = g.order.filter((id) => g.sideOf[id] === sid);
      const teamSide = g.teamMode ? true : members.length > 1;
      const gaveUp = forfeited.includes(sid);
      const ps = g.pieces[sid];
      const home = ps.filter((x) => x === HOME).length;
      const done = ps.filter((x) => x === DONE).length;
      const card = document.createElement('div');
      const place = (g.ranking || []).indexOf(sid);
      card.className = 'pcard' + (g.side === sid && g.phase !== 'over' ? ' turn' : '') + (sid === mySide ? ' me' : '') + (place >= 0 || gaveUp ? ' ranked' : '') + (gaveUp ? ' gave-up' : '');
      card.style.setProperty('--c', COLOR[g.sideColors[sid]]);
      card.innerHTML = `
        <div class="ptop"><span class="chip"></span><span class="pname"></span><span class="pstat"></span><span class="rank-badge"></span></div>
        <div class="members"></div>
        <div class="augs"></div>
        <div class="tray"></div>`;
      const badge = card.querySelector('.rank-badge');
      if (place >= 0) badge.textContent = sid === g.loser ? '🐢 꼴등' : `${MEDAL[place] ?? '🏅'} ${place + 1}등`;
      else if (gaveUp) badge.textContent = '🚪 기권';
      else badge.remove();
      if (teamSide) {
        card.querySelector('.pname').textContent = g.sideNames[sid] + (sid === mySide ? ' (우리 팀)' : '');
        const mbox = card.querySelector('.members');
        for (const id of members) {
          const p = player(id) || { name: '?' };
          const m = document.createElement('span');
          m.className = 'member' + (g.current === id && g.phase !== 'over' ? ' now' : '');
          m.textContent = p.name + (id === me ? '(나)' : '') + (status(p) ? ` · ${status(p)}` : '');
          if (!p.connected && !p.left && p.kickAt) {
            m.dataset.kickAt = p.kickAt;
            m.dataset.label = p.name + (id === me ? '(나)' : '') + ' · ';
          }
          mbox.appendChild(m);
        }
        if (!members.length) {
          const m = document.createElement('span');
          m.className = 'member';
          m.textContent = '모두 나감';
          mbox.appendChild(m);
        }
      } else {
        const p = player(members[0]) || { name: (g.sideNames[sid] || '?').replace(/ 님$/, ''), connected: true };
        card.querySelector('.pname').textContent = p.name + (members[0] === me ? ' (나)' : '');
        const pstat = card.querySelector('.pstat');
        pstat.textContent = gaveUp ? '나감' : status(p);
        if (!gaveUp && !p.connected && !p.left && p.kickAt) pstat.dataset.kickAt = p.kickAt;
        card.querySelector('.members').remove();
      }
      const augBox = card.querySelector('.augs');
      if (g.augMode && !g.initialDraft) {
        for (const id of members) {
          for (const a of g.aug[id] || []) {
            const def = augDef(g, a.id);
            const chip = document.createElement('span');
            chip.className = 'aug-chip' + (a.charges > 0 ? ' ready' : '');
            chip.textContent = `${def.icon} ${def.name}` + (teamSide ? ` · ${nameOf(id)}` : '') + augStatus(def, a, true);
            const tipDef = { icon: def.icon, name: def.name, desc: `${def.desc} · 지금: ${augStatus(def, a)}`, neutral: true };
            chip.addEventListener('mouseenter', () => showTip(chip, tipDef));
            chip.addEventListener('mouseleave', hideTip);
            chip.addEventListener('click', (e) => {
              e.stopPropagation();
              showTip(chip, tipDef);
            });
            if (g.jinxed.includes(id)) chip.textContent += ' 🌀';
            augBox.appendChild(chip);
          }
        }
      } else augBox.remove();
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
    renderMini(g, legal);
  }

  /** 모바일: 판 밑 작은 현황 — 편마다 색 점 + 아직 못 나간 말 수(다 나갔으면 ✓, 기권이면 🚪). 내 편은 대기 말을 눌러 내보낼 수도 있음 */
  function renderMini(g, legal) {
    const box = $('#mini-status');
    box.innerHTML = '';
    const mySide = g.sideOf[me];
    const forfeited = g.forfeited || [];
    for (const sid of g.sides) {
      const ps = g.pieces[sid];
      const done = ps.filter((x) => x === DONE).length;
      const home = ps.filter((x) => x === HOME).length;
      const gaveUp = forfeited.includes(sid);
      const out = gaveUp || done === ps.length;
      const chip = document.createElement('span');
      chip.className = 'ms' + (g.side === sid && g.phase !== 'over' ? ' turn' : '') + (sid === mySide ? ' me' : '') + (out ? ' ranked' : '');
      chip.style.setProperty('--c', COLOR[g.sideColors[sid]]);
      chip.title = g.sideNames[sid] || '';
      chip.innerHTML = `<i></i>${sid === mySide ? '<span>나</span>' : ''}<b>${gaveUp ? '🚪' : out ? '✓' : ps.length - done}</b>`;
      if (sid === mySide && home > 0 && !gaveUp) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ms-home';
        b.textContent = `대기 ${home}`;
        if (legal.some((m) => m.from === HOME)) {
          b.classList.add('movable');
          if (selFrom === HOME) b.classList.add('selected');
          b.onclick = () => pick(HOME);
        } else b.disabled = true;
        chip.appendChild(b);
      }
      box.appendChild(chip);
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
      Sound.play('throw');
      setTimeout(() => Sound.play('result', lt.result), 420);
      const who = lt.by === me ? '' : `${nameOf(lt.by)} · `;
      banner(who + RN[lt.result] + (lt.result >= 4 ? '!' : ''), lt.result >= 4 || lt.result < 0);
    }

    const cur = nameOf(g.current);
    const teamGame = g.teamMode ?? g.sides.length < g.order.length;
    let msg;
    if (g.phase === 'over') msg = '판이 끝났습니다.';
    else if (g.phase === 'draft') msg = '증강을 고르는 중…';
    else if (!myTurn && teamGame && g.side === g.sideOf[me]) msg = `팀원 ${cur} 님 차례`;
    else if (!myTurn && teamGame) msg = `${g.sideNames[g.side]} · ${cur} 님 차례`;
    else if (!myTurn) msg = `${cur} 님 차례`;
    else if (g.phase === 'throw') msg = g.pending.length ? '한 번 더 던지세요!' : '내 차례 — 윷을 던지세요';
    else if (selFrom !== null) msg = g.pending.length > 1 ? '표시된 곳 중 아무 데나 누르세요 — 끗수 순서는 자유' : '갈 곳을 누르세요';
    else msg = g.pending.length > 1 ? '말을 누르면 끗수마다 갈 수 있는 곳이 다 보여요' : '움직일 말을 고르세요';
    $('#turn-msg').textContent = msg;

    const pend = $('#pending');
    pend.innerHTML = '';
    g.pending.forEach((r, i) => {
      const b = document.createElement('button');
      b.className = 'rchip' + (r < 0 ? ' back' : r >= 4 ? ' bonus' : '');
      b.textContent = RN[r];
      // 남은 끗수 표시용 (쓸 끗수는 판 위 실루엣을 눌러서 고른다)
      b.disabled = true;
      pend.appendChild(b);
    });

    const myThrow = myTurn && g.phase === 'throw' && !g.pending.length;
    if (myThrow && !wasMyThrow && seenThrow) setTimeout(() => Sound.play('turn'), 900);
    wasMyThrow = myThrow;
    $('#btn-throw').disabled = !(myTurn && g.phase === 'throw');
    updateThrowFloat();
  }

  // 던지기 버튼이 화면에서 가려지면(모바일에서 증강·채팅 때문에 밀려 내려감) 내 차례에 판 가운데 버튼을 띄운다
  let throwBtnVisible = true;
  function updateThrowFloat() {
    const g = room?.game;
    const show = !!g && !$('#btn-throw').disabled && !throwBtnVisible && !$('#screen-game').classList.contains('hidden');
    $('#btn-throw-float').classList.toggle('hidden', !show);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      ([e]) => {
        throwBtnVisible = e.isIntersecting && e.intersectionRatio >= 0.6;
        updateThrowFloat();
      },
      { threshold: [0, 0.6, 1] },
    ).observe($('#btn-throw'));
  }

  function token(color, count, movable = false) {
    const g = el('g', { class: 'token' });
    if (movable) {
      el('circle', { r: 27, class: 'halo-solid' }, g);
      el('circle', { r: 24, class: 'halo' }, g);
    }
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
    const mySide = g.sideOf[me];
    const targets = selFrom === null ? [] : targetsFrom(legal, selFrom);
    for (const sid of g.sides) {
      const color = g.sideColors[sid];
      const counts = {};
      for (const pos of g.pieces[sid]) if (pos !== HOME && pos !== DONE) counts[pos] = (counts[pos] || 0) + 1;
      for (const [posStr, n] of Object.entries(counts)) {
        const pos = Number(posStr);
        const isMovable = legal.some((m) => m.from === pos);
        const t = token(color, n, isMovable);
        t.style.transform = at(pos);
        t.dataset.from = pos;
        if (g.stuck?.[sid]?.some((st, i) => st && g.pieces[sid][i] === pos)) {
          t.classList.add('stuck');
          el('text', { x: -18, y: -14, class: 'stuck-t' }, t).textContent = '🍯';
        }
        if (isMovable) {
          t.classList.add('movable');
          if (selFrom === pos) t.classList.add('selected');
        }
        // 잡을 상대 말: 말을 직접 눌러도 이동된다
        if (sid !== mySide && targets.some((m) => m.captures && !m.protectedBy && m.dest === pos)) t.classList.add('capturable');
        if (freshMove && sid === lm.side && pos === lm.dest) mover = t;
        layer.appendChild(t);
      }
    }
    if (freshMove) {
      seenMove = lm.seq;
      const tdef = lm.tile && g.tileDefs?.[lm.tile.type];
      if (lm.captured) {
        banner(`잡았다!`, true);
        setTimeout(() => Sound.play('capture'), Math.max(0, lm.path.length * 170 - 100));
      }
      else if (lm.gust) banner('🌬️ 돌풍!', true);
      else if (lm.freeze) banner('❄️ 빙결!', true);
      else if (lm.trap) banner('🪤 함정 설치!', true);
      else if (lm.lightning) banner('⚡ 번개!', true);
      else if (lm.reflect) banner('🪞 반사!', true);
      else if (lm.wall) banner('🧱 바리케이드!', false);
      else if (lm.supply) banner('🎁 보급!', false);
      else if (lm.gamble) banner(lm.gamble === 'win' ? '🎰 승부 성공!' : lm.gamble === 'lose' ? '🎰 아쉬워…' : '🎰 제자리', lm.gamble === 'lose');
      else if (lm.blocked) banner(lm.blocked === 'shield' ? '🛡️ 막혔다!' : '🏯 안전지대!', true);
      else if (lm.tile?.reflected) banner('🪞 함정 반사!', true);
      else if (tdef) banner(`${tdef.icon} ${lm.tile.ignored ? '함정 부숨!' : tdef.name + '!'}`, tdef.bad && !lm.tile.ignored);
      else if (lm.dest === DONE) banner('완주!', false);
      if (!lm.captured && lm.dest !== DONE && lm.count > 1) Sound.play('stack');
      if (mover && !lm.freeze) animateAlong(mover, lm);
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
      Sound.play('step', i);
      t.style.transform = at(steps[i++]);
    };
    tick();
    animating = setInterval(tick, 170);
  }

  /** 판 구석: 전체 몇 턴째인지, (증강전) 내 몇 번째 차례인지와 다음 증강까지 남은 턴 */
  function renderTurnInfo(g) {
    const box = $('#turn-info');
    const parts = [];
    if (g.turnNo) parts.push(`전체 ${g.turnNo}턴`);
    if (g.augMode && g.order.includes(me) && g.turnsOf) {
      const done = g.turnsOf[me] ?? 0;
      const nextAt = (g.draftTurns || []).find((t) => t > done);
      parts.push(done ? `내 턴 ${done}번째` : "내 턴 아직");
      parts.push(nextAt ? `다음 증강 ${nextAt - done}턴 뒤` : '증강 다 모음');
    }
    box.textContent = parts.join(' · ');
    box.classList.toggle('hidden', !parts.length || g.phase === 'over');
  }

  function renderTargets(g, legal) {
    const tl = $('#layer-targets');
    const pl = $('#layer-path');
    tl.innerHTML = '';
    pl.innerHTML = '';
    if (selFrom === null) return;
    const targets = targetsFrom(legal, selFrom);
    const dots = new Set();
    for (const m of targets) for (const n of m.path.slice(0, -1)) if (n !== DONE) dots.add(n);
    for (const t of targets) dots.delete(t.dest);
    for (const n of dots) el('circle', { cx: POS[n][0], cy: POS[n][1], r: 6, class: 'path-dot' }, pl);
    // 멀리 가는 곳부터 그려서 가까운 곳 라벨이 위에 오게
    for (const m of [...targets].sort((a, b) => b.steps - a.steps)) {
      const [x, y] = POS[m.dest];
      const tg = el('g', { class: 'target', transform: `translate(${x} ${y})`, 'data-target': '1', 'data-ri': m.resultIndex }, tl);
      const isCapture = !!m.captures && !m.protectedBy && m.dest !== DONE;
      if (isCapture) tg.classList.add('capture');
      el('circle', { r: m.dest === DONE ? 26 : isCapture ? 32 : 28, class: 'target-ring' + (isCapture ? ' capture' : '') }, tg);
      // 이 실루엣에 쓰는 끗수
      el('text', { y: 6, class: 'target-t' + (m.result < 0 ? ' back' : '') }, tg).textContent = RN[m.result];
      const tdef = m.tile && g.tileDefs?.[m.tile];
      let label = null;
      let warn = false;
      if (m.dest === DONE) label = '🏁 나기';
      else if (m.protectedBy) [label, warn] = [m.protectedBy === 'shield' ? '🛡️ 방패에 막힘' : '🏯 못 잡음', true];
      else if (isCapture) label = '⚔️ 잡기!';
      else if (tdef) [label, warn] = [`${tdef.icon} ${tdef.name}`, tdef.bad];
      else if (m.joins) label = '업기';
      else if (m.walled) [label, warn] = ['🧱 벽에 막힘', true];
      if (label) {
        // 글자가 아니라 버튼처럼 보이는 알약 모양 (누르면 이동)
        const w = label.length * 15 + 30;
        const pos = el('g', { transform: 'translate(0 -46)' }, tg);
        const pill = el('g', { class: 'pill ' + (isCapture ? 'capture' : warn ? 'warn' : '') }, pos);
        el('rect', { x: -w / 2, y: -16, width: w, height: 32, rx: 16, class: 'pill-bg' }, pill);
        el('text', { y: 6, class: 'pill-t' }, pill).textContent = label;
      }
    }
  }

  // ---------- 증강전 ----------
  const augDef = (g, id) => g.augDefs.find((d) => d.id === id);

  /** 충전/대기 상태 문구 */
  function augStatus(def, a, short = false) {
    const every = a.every || def.every; // 1:1·2:2에선 서버가 늦춘 주기를 보내 준다
    if (def.id === 'savings') {
      if (a.bank == null) return short ? ' (빈 통장)' : '통장이 비어 있어요';
      return short ? ` (${RN[a.bank]})` : `통장: ${RN[a.bank]}${a.bankIn ? ` · ${a.bankIn}턴 뒤 이자` : ' · 최대'}`;
    }
    if (def.kind === 'active') {
      if (a.charges > 0) return short ? ' ●' : '사용 가능';
      if (!def.every) return short ? ' (사용함)' : '이미 사용함';
      const left = every - (a.turns % every);
      return short ? ` (${left}턴)` : `${left}턴 뒤 충전`;
    }
    if (def.id === 'shield') {
      if (a.charges > 0) return short ? ' ●' : '방패 준비됨';
      const left = every - (a.turns % every);
      return short ? ` (${left}턴)` : `${left}턴 뒤 충전`;
    }
    if (def.id === 'shortcut') return short ? ` (${a.left}회)` : `지름길 ${a.left}회 남음`;
    if (def.id === 'underdog') return short ? (a.active ? ' ●' : '') : a.active ? '발동 중 (앞선 편이 있음)' : '앞선 편이 없어 쉬는 중';
    if (def.id === 'doublethrow') {
      const left = every - (a.turns % every);
      return short ? ` (${left}턴)` : left === every ? '이번 차례 발동!' : `${left}턴 뒤 발동`;
    }
    if (def.cooldown && a.rest > 0) return short ? ` (쉼 ${a.rest})` : `${a.rest}턴 쉬는 중`;
    return short ? '' : '항상 적용';
  }

  // 함정/좋은 칸 설명 말풍선 (마우스를 올리거나, 터치 기기에선 눌러서 보기)
  const tip = $('#tip');
  function showTip(tileEl, def) {
    tip.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = `${def.icon} ${def.name}`;
    tip.append(b, document.createTextNode(def.desc));
    tip.className = 'tip show ' + (def.neutral ? 'neutral' : def.bad ? 'bad' : 'good');
    const r = tileEl.getBoundingClientRect();
    const w = tip.offsetWidth;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const above = r.top - tip.offsetHeight - 10 >= 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above ? r.top - tip.offsetHeight - 10 : r.bottom + 10}px`;
  }
  const hideTip = () => tip.classList.remove('show');

  function renderTiles(g) {
    const layer = $('#layer-tiles');
    layer.innerHTML = '';
    hideTip();
    if (!g.augMode) return;
    for (const [node, type] of Object.entries(g.tiles || {})) {
      let def = g.tileDefs[type];
      const [x, y] = POS[node];
      const sup = g.supply?.[node];
      if (sup) {
        // 보급 칸: 주인 편만 밟을 수 있다
        const mine = sup.side === g.sideOf[me];
        def = { ...def, name: `보급 ${def.name} (${g.sideNames[sup.side]} 전용)`, desc: `${def.desc} · ${mine ? '나만' : '그 편만'} 밟을 수 있어요 · ${sup.left}턴 뒤 사라짐` };
      }
      const t = el('g', { class: 'tile ' + (def.bad ? 'bad' : 'good') + (sup ? ' supply' + (sup.side === g.sideOf[me] ? ' mine' : ' theirs') : ''), transform: `translate(${x} ${y})` }, layer);
      el('circle', { r: 17, class: 'tile-bg' }, t);
      el('text', { y: 6, class: 'tile-t' }, t).textContent = def.icon;
      if (sup) el('text', { x: 15, y: -11, class: 'tile-left' }, t).textContent = sup.left;
      t.addEventListener('mouseenter', () => showTip(t, def));
      t.addEventListener('mouseleave', hideTip);
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        showTip(t, def);
      });
    }
  }

  /** 바리케이드 벽 */
  function renderWalls(g) {
    const layer = $('#layer-tiles');
    for (const [node, w] of Object.entries(g.walls || {})) {
      const [x, y] = POS[node];
      const t = el('g', { class: 'wall', transform: `translate(${x} ${y})` }, layer);
      el('rect', { x: -19, y: -19, width: 38, height: 38, rx: 9, class: 'wall-bg' }, t);
      el('text', { y: 7, class: 'tile-t' }, t).textContent = '🧱';
      const def = { icon: '🧱', name: `바리케이드 (${g.sideNames[w.side]})`, desc: '세운 편의 다음 차례까지 상대 말은 이 칸을 넘지 못하고 멈춰요.', bad: true };
      t.addEventListener('mouseenter', () => showTip(t, def));
      t.addEventListener('mouseleave', hideTip);
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        showTip(t, def);
      });
    }
  }

  function renderMyAug(g) {
    const box = $('#my-aug');
    const list = g.augMode && g.aug?.[me];
    if (!list?.length || g.phase === 'over') {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = '';
    box.classList.toggle('ready', list.some((a) => a.canUse));

    // 몇 장 모았고 다음 증강은 언제인지
    const max = 1 + g.draftTurns.length;
    const done = g.turnsOf?.[me] ?? 0;
    const nextAt = g.draftTurns.find((t) => t > done);
    const head = document.createElement('div');
    head.className = 'ma-count';
    head.textContent = `내 증강 ${list.length}/${max}` + (list.length < max && nextAt ? ` · 내 ${nextAt}번째 차례에 한 장 더 (${nextAt - done}차례 뒤)` : '');
    box.appendChild(head);

    for (const a of list) {
      const def = augDef(g, a.id);
      const item = document.createElement('div');
      item.className = 'ma-item' + (a.canUse ? ' ready' : '');
      item.innerHTML = `
        <div class="ma-head"><span class="ma-icon"></span><div><div class="ma-name"></div><div class="ma-state"></div></div></div>
        <div class="ma-desc"></div>
        <div class="ma-actions"></div>`;
      item.querySelector('.ma-icon').textContent = def.icon;
      item.querySelector('.ma-name').textContent = def.name;
      item.querySelector('.ma-state').textContent = augStatus(def, a);
      item.querySelector('.ma-desc').textContent = def.desc;
      const actions = item.querySelector('.ma-actions');
      if (def.kind === 'active') {
        let opts = def.id === 'choose' ? [[1, '도'], [2, '개'], [3, '걸'], [4, '윷']] : [[null, '능력 쓰기']];
        if (def.id === 'savings') {
          // 비었으면 남은 도·개·걸 중 넣을 것, 차 있으면 꺼내기
          const seen = new Set();
          opts = a.bank == null
            ? (g.current === me && g.phase === 'move' ? g.pending : [])
                .map((r, i) => [i, r])
                .filter(([, r]) => r >= 1 && r <= 3 && !seen.has(r) && seen.add(r))
                .map(([i, r]) => [i, `${RN[r]} 넣기`])
            : [['out', `${RN[a.bank]} 꺼내 쓰기`]];
          if (!opts.length) opts = [[null, '도·개·걸이 나오면 넣을 수 있어요']];
        }
        for (const [choice, label] of opts) {
          const b = document.createElement('button');
          b.className = 'btn small' + (a.canUse ? ' primary' : '');
          b.textContent = label;
          b.disabled = !a.canUse;
          b.onclick = () => socket.emit('ability', { augId: a.id, choice });
          actions.appendChild(b);
        }
      }
      box.appendChild(item);
    }
  }

  function renderDraft(g) {
    const ov = $('#draft');
    const choosing = g.drafters?.includes(me);
    // 판 도중 증강은 고르는 사람에게만 창을 띄운다 (나머지는 판을 계속 본다)
    if (g.phase !== 'draft' || !(g.initialDraft || choosing)) {
      ov.classList.add('hidden');
      return;
    }
    ov.classList.remove('hidden');
    const mine = g.offers[me] || [];
    const picked = g.picked[me];
    const have = g.aug[me]?.length ?? 0;
    const max = 1 + g.draftTurns.length;
    ov.querySelector('.draft-title').textContent = g.initialDraft ? '증강 고르기' : `증강 한 장 더 (${have + 1}/${max})`;
    ov.querySelector('.draft-sub').textContent = g.initialDraft
      ? `세 장 중 한 장을 골라 쓰세요. 내 ${g.draftTurns.join('·')}번째 차례에 한 장씩 더 고를 수 있어요.`
      : '세 장 중 한 장을 골라 지금 가진 증강에 더하세요.';
    const box = $('#draft-options');
    box.innerHTML = '';
    if (!picked) {
      for (const id of mine) {
        const def = augDef(g, id);
        const c = document.createElement('button');
        c.className = 'aug-card ' + def.kind;
        c.innerHTML = '<div class="ac-icon"></div><div class="ac-name"></div><div class="ac-kind"></div><div class="ac-desc"></div>';
        c.querySelector('.ac-icon').textContent = def.icon;
        c.querySelector('.ac-name').textContent = def.name;
        c.querySelector('.ac-kind').textContent = def.kind === 'active' ? '능동 · 눌러서 사용' : '자동 발동';
        c.querySelector('.ac-desc').textContent = def.desc;
        c.onclick = () => socket.emit('pick', { augId: id });
        box.appendChild(c);
      }
    }
    const waiting = g.drafters.map(nameOf);
    $('#draft-status').textContent = picked
      ? `골랐습니다! ${waiting.length ? `${waiting.join(', ')} 님을 기다리는 중…` : ''}`
      : g.initialDraft
        ? `${g.order.length - waiting.length}/${g.order.length}명 고름`
        : '';
  }

  function pick(from) {
    if (selFrom === from) {
      // 같은 말을 다시 눌렀을 때 갈 곳이 하나뿐이면 바로 간다
      const targets = targetsFrom(myLegal(), from);
      if (targets.length === 1) return doMove(targets[0].resultIndex);
      return;
    }
    selFrom = from;
    render();
  }

  function doMove(resultIndex) {
    if (selFrom === null || !Number.isInteger(resultIndex)) return;
    socket.emit('move', { resultIndex, from: selFrom });
    selFrom = null;
  }

  function onBoardClick(e) {
    if (!room?.game) return;
    const tgt = e.target.closest('[data-ri]');
    if (tgt) return doMove(Number(tgt.dataset.ri));
    const cap = e.target.closest('.token.capturable');
    if (cap) {
      const m = targetsFrom(myLegal(), selFrom).find((x) => x.dest === Number(cap.dataset.from));
      if (m) return doMove(m.resultIndex);
    }
    const t = e.target.closest('.token.movable');
    if (t) return pick(Number(t.dataset.from));
    if (selFrom !== null) {
      selFrom = null;
      render();
    }
  }

  svg.addEventListener('click', onBoardClick);
  document.addEventListener('click', hideTip);

  // ---------- 다크모드 ----------
  // ---------- 증강 도감 (? 버튼) ----------
  const helpEl = $('#help');
  let helpData = null;
  let helpTab = 'all';
  function renderHelp() {
    const body = $('#help-body');
    body.innerHTML = '';
    const { augments, tiles, draftTurns, offerCount } = helpData;
    const intro = document.createElement('p');
    intro.className = 'help-intro';
    intro.textContent =
      `증강전: 시작할 때 ${offerCount}장 중 1장을 고르고, 내 ${draftTurns.join('·')}번째 차례에 한 장씩 더 고릅니다(최대 ${1 + draftTurns.length}장). ` +
      '능동 증강은 충전되면 내 차례에 눌러서 쓰고, 자동 증강은 조건이 되면 저절로 발동해요. "한 번 더 던지기" 계열은 최대 2장까지만 나옵니다.';
    body.appendChild(intro);

    const seg = document.createElement('div');
    seg.className = 'seg help-tabs';
    for (const [v, label] of [['all', '전체'], ['active', '능동'], ['passive', '자동'], ['tile', '특수 칸']]) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = v === helpTab ? 'on' : '';
      b.onclick = () => {
        helpTab = v;
        renderHelp();
      };
      seg.appendChild(b);
    }
    body.appendChild(seg);

    const grid = document.createElement('div');
    grid.className = 'help-grid';
    if (helpTab !== 'tile') {
      for (const d of augments.filter((x) => helpTab === 'all' || x.kind === helpTab)) {
        const c = document.createElement('div');
        c.className = 'help-card ' + d.kind;
        c.innerHTML = '<div class="hc-top"><span class="hc-icon"></span><span class="hc-name"></span><span class="hc-kind"></span></div><div class="hc-desc"></div>';
        c.querySelector('.hc-icon').textContent = d.icon;
        c.querySelector('.hc-name').textContent = d.name;
        c.querySelector('.hc-kind').textContent = d.kind === 'active' ? '능동' : '자동';
        c.querySelector('.hc-desc').textContent = d.desc;
        grid.appendChild(c);
      }
    }
    if (helpTab === 'all' || helpTab === 'tile') {
      for (const t of Object.values(tiles)) {
        const c = document.createElement('div');
        c.className = 'help-card tile ' + (t.bad ? 'bad' : 'good');
        c.innerHTML = '<div class="hc-top"><span class="hc-icon"></span><span class="hc-name"></span><span class="hc-kind"></span></div><div class="hc-desc"></div>';
        c.querySelector('.hc-icon').textContent = t.icon;
        c.querySelector('.hc-name').textContent = t.name;
        c.querySelector('.hc-kind').textContent = t.bad ? '함정 칸' : '좋은 칸';
        c.querySelector('.hc-desc').textContent = t.desc;
        grid.appendChild(c);
      }
    }
    body.appendChild(grid);
  }
  async function openHelp() {
    helpEl.classList.remove('hidden');
    if (!helpData) {
      $('#help-body').textContent = '불러오는 중…';
      try {
        helpData = await (await fetch('/api/augments')).json();
      } catch {
        $('#help-body').textContent = '증강 정보를 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.';
        return;
      }
    }
    renderHelp();
  }
  const closeHelp = () => helpEl.classList.add('hidden');
  $('#btn-help').onclick = () => (helpEl.classList.contains('hidden') ? openHelp() : closeHelp());
  $('#help-close').onclick = closeHelp;
  helpEl.addEventListener('click', (e) => {
    if (e.target === helpEl) closeHelp();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !helpEl.classList.contains('hidden')) closeHelp();
  });

  const themeBtn = $('#btn-theme');
  const applyTheme = (t) => {
    document.documentElement.dataset.theme = t;
    themeBtn.textContent = t === 'dark' ? '☀️' : '🌙';
    themeBtn.title = t === 'dark' ? '라이트 모드로' : '다크 모드로';
  };
  applyTheme(document.documentElement.dataset.theme || 'light');
  themeBtn.onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('yut_theme', next);
    applyTheme(next);
  };
  $('#btn-throw').onclick = () => {
    $('#btn-throw').disabled = true;
    updateThrowFloat();
    socket.emit('throw');
  };
  $('#btn-throw-float').onclick = () => {
    if (!$('#btn-throw').disabled) $('#btn-throw').click();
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
  /** 게임 화면: 진행 기록 + 채팅 / 대기실: 채팅만 */
  function renderFeed(feed = $('#feed'), withLog = true) {
    const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    const items = [
      ...(withLog ? room.game?.log || [] : []).map((x) => ({ ...x, kind: 'log' })),
      ...room.chat.map((x) => ({ ...x, kind: 'chat' })),
    ].sort((a, b) => a.t - b.t).slice(-80);
    feed.innerHTML = '';
    if (!withLog && !items.length) {
      const d = document.createElement('div');
      d.className = 'fitem log';
      d.textContent = '아직 대화가 없어요. 먼저 인사해 보세요 👋';
      feed.appendChild(d);
    }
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
  // ---------- 모바일: 던지기 · 플레이어 · 증강 · 채팅 넘겨 보기 ----------
  const swipe = $('#swipe');
  const swipeTabs = [...document.querySelectorAll('.swipe-tab')];
  const paneOf = (t) => $(t.dataset.target);
  const unreadDot = $('.swipe-tab .unread');
  let seenChatT = 0; // 채팅 쪽을 마지막으로 봤을 때까지의 가장 늦은 글 시각
  const isMobileSwipe = () => getComputedStyle(swipe).display === 'flex';
  /** 지금 가장 많이 보이는(왼쪽에 붙은) 칸 */
  function activePane() {
    const left = swipe.getBoundingClientRect().left;
    let best = null;
    for (const t of swipeTabs) {
      const p = paneOf(t);
      if (p.classList.contains('hidden')) continue;
      const d = Math.abs(p.getBoundingClientRect().left - left);
      if (!best || d < best.d) best = { t, p, d };
    }
    return best;
  }
  /** 탭을 누르거나 자동으로 옮길 땐 중간 칸을 훑지 않고 바로 그 칸으로 (손으로 미는 건 그대로 한 칸씩) */
  function goPane(sel, smooth = false) {
    const p = $(sel);
    if (!p || p.classList.contains('hidden') || !isMobileSwipe()) return;
    swipe.scrollTo({ left: p.offsetLeft - 4, behavior: smooth ? 'smooth' : 'auto' });
  }
  function syncTabs() {
    const a = activePane();
    for (const t of swipeTabs) {
      t.classList.toggle('hidden', paneOf(t).classList.contains('hidden')); // 증강이 없으면 증강 탭도 없음
      t.classList.toggle('on', !!a && a.t === t);
    }
    // 플레이어 칸을 보고 있으면 작은 현황은 숨김(자리는 그대로 둬서 화면이 안 출렁이게)
    $('#mini-status').classList.toggle('off', !!a && a.p === $('#players'));
  }
  function syncSwipe() { syncTabs(); }
  /** 지금 채팅 쪽을 보고 있는지 (넓은 화면이면 항상 보이는 셈) */
  const chatVisible = () => !isMobileSwipe() || activePane()?.p === $('.game-feed');
  function noteUnread() {
    const chat = room?.chat || [];
    if (chatVisible()) seenChatT = chat.reduce((m, c) => Math.max(m, c.t), seenChatT);
    const fresh = chat.some((c) => c.t > seenChatT && c.from !== me);
    unreadDot.classList.toggle('hidden', !fresh);
  }
  swipe.addEventListener('scroll', () => {
    syncTabs();
    noteUnread();
  }, { passive: true });
  window.addEventListener('resize', syncTabs);
  for (const t of swipeTabs) t.onclick = () => goPane(t.dataset.target);

  for (const [form, input] of [['#chat-form', '#chat-input'], ['#room-chat-form', '#room-chat-input']]) {
    $(form).addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $(input);
      const text = inp.value.trim();
      if (text) socket.emit('chat', { text });
      inp.value = '';
    });
  }

  // ---------- 제한 시간 ----------
  /** 연결 끊긴 사람: "연결 끊김 · 23초 뒤 퇴장" */
  function kickText(kickAt) {
    if (!kickAt) return '연결 끊김';
    return `연결 끊김 · ${Math.ceil(Math.max(0, kickAt - Date.now()) / 1000)}초 뒤 퇴장`;
  }

  function tickTimer() {
    for (const node of document.querySelectorAll('[data-kick-at]')) node.textContent = (node.dataset.label || '') + kickText(Number(node.dataset.kickAt));
    const g = room?.game;
    const box = $('#timer');
    const dt = $('#draft-timer');
    const active = g && deadline && g.phase !== 'over';
    if (!active) {
      box.classList.add('hidden');
      dt.textContent = '';
      return;
    }
    const left = Math.max(0, deadline - Date.now());
    const secs = Math.ceil(left / 1000);
    if (g.phase === 'draft') {
      dt.textContent = g.picked?.[me] ? '' : `⏱ ${secs}초 안에 고르지 않으면 첫 번째 카드로 정해져요`;
      dt.classList.toggle('urgent', secs <= 5);
      box.classList.add('hidden');
      return;
    }
    const mine = g.current === me;
    box.classList.remove('hidden');
    box.classList.toggle('mine', mine);
    box.classList.toggle('urgent', mine && secs <= 3);
    box.querySelector('.timer-bar').style.transform = `scaleX(${Math.min(1, left / (room.turnMs || 10000))})`;
    box.querySelector('.timer-t').textContent = mine ? `${secs}초 안에 ${g.phase === 'throw' ? '던지세요' : '옮기세요'}` : `${secs}초`;
  }
  setInterval(tickTimer, 100);

  // ---------- 진입 ----------
  function render() {
    if (!room) {
      show('screen-home');
      boardBuilt = false;
      return;
    }
    if (room.gameNo !== lastGameNo) {
      // 새 판: 애니메이션 기록 초기화
      lastGameNo = room.gameNo;
      seenThrow = seenMove = seenRank = 0;
      $('#sticks').innerHTML = '';
    }
    const g = room.game;
    // 끝난 판: 결과를 닫았거나, 끝난 뒤에 새로 들어온 사람은 대기실을 본다
    const inLobby = !g || (g.phase === 'over' && (dismissedGameNo === room.gameNo || !g.order.includes(me)));
    if (inLobby) {
      $('#win').classList.add('hidden');
      return renderRoom();
    }
    renderGame();
  }
  render();
})();

'use strict';

/**
 * 증강전 카드 30종.
 * kind: passive(자동) | active(눌러서 사용)
 * every: 내 차례 N번마다 1회 충전 / max: 최대 보유 / initial: 시작 보유
 * 판도를 뒤집지 않도록 대부분 "1칸 더" 또는 "한 번 더 던지기" 수준으로 맞췄다.
 */
const AUGMENTS = [
  { id: 'shield', icon: '🛡️', name: '무적 방패', kind: 'passive', every: 8, max: 1,
    desc: '8턴마다 방패 1개 충전(최대 1개). 내 편 말이 잡힐 때 방패가 막아 주고, 상대 말은 한 칸 앞에 멈춥니다.' },
  { id: 'doublethrow', icon: '🎲', name: '연타', kind: 'passive', every: 8,
    desc: '8번째 차례마다 윷을 한 번 더 던집니다.' },
  { id: 'reroll', icon: '🔁', name: '다시 던지기', kind: 'active', every: 3, max: 1,
    desc: '3턴마다 1회 충전. 마지막에 나온 결과를 버리고 다시 던집니다.' },
  { id: 'choose', icon: '🎯', name: '마음대로', kind: 'active', every: 10, initial: 1, max: 1,
    desc: '처음 1회 + 10턴마다 충전. 던지는 대신 도·개·걸·윷 중 원하는 결과를 고릅니다.' },
  { id: 'jinx', icon: '🌀', name: '훼방', kind: 'active', every: 2, max: 1,
    desc: '2턴마다 1회 충전(상대 편이 하나뿐인 1:1·2:2에선 4턴). 다음 상대가 처음 던진 결과를 두 칸 줄입니다(최소 도).' },
  { id: 'gust', icon: '🌬️', name: '돌풍', kind: 'active', every: 2, max: 1,
    desc: '2턴마다 1회 충전. 판 위 상대 말 하나를 무작위로 두 칸(어려우면 한 칸) 뒤로 밀어냅니다.' },
  { id: 'quickstart', icon: '🐎', name: '쌍마차', kind: 'passive', cooldown: 6,
    desc: '새 말을 낼 때 대기 중인 말 하나가 함께 나와 업힙니다. (발동 후 6턴 쉼)' },
  { id: 'headstart', icon: '🐣', name: '첫걸음', kind: 'passive',
    desc: '시작할 때 말 두 개가 업힌 채 이미 걸 자리(3번 칸)에 나가 있습니다.' },
  { id: 'sprint', icon: '💨', name: '질주', kind: 'passive',
    desc: '걸·윷·모가 나오면 1칸 더 갑니다.' },
  { id: 'porter', icon: '🎒', name: '짐꾼', kind: 'passive',
    desc: '업힌 말을 움직일 때 2개면 1칸, 3개 이상이면 2칸 더 갑니다.' },
  { id: 'shortcut', icon: '🧭', name: '지름길 달인', kind: 'passive',
    desc: '모서리(모·뒷모)를 지나가기만 해도 지름길로 꺾습니다. (판당 2번만)' },
  { id: 'blessing', icon: '🍀', name: '전화위복', kind: 'passive',
    desc: '도나 빽도가 나오면 걸로 바뀝니다.' },
  { id: 'lucky', icon: '✨', name: '행운아', kind: 'passive',
    desc: '윷가락이 배(평평한 면)로 떨어질 확률이 조금 높습니다. 걸·윷이 잘 나와요.' },
  { id: 'hunter', icon: '🏹', name: '사냥꾼', kind: 'passive', cooldown: 10,
    desc: '상대 말을 잡으면 한 번이 아니라 두 번 더 던집니다. (발동 후 10턴 쉼)' },
  { id: 'revenge', icon: '🔥', name: '복수심', kind: 'passive', cooldown: 9,
    desc: '내 편 말이 잡히면 다음 내 차례에 한 번 더 던집니다. (발동 후 9턴 쉼)' },
  { id: 'safezone', icon: '🏯', name: '안전지대', kind: 'passive',
    desc: '두 모서리(모·뒷모)에 있는 내 편 말은 잡히지 않습니다.' },
  { id: 'finisher', icon: '🏁', name: '마무리', kind: 'passive',
    desc: '말을 완주시키면 한 번 더 던집니다.' },
  { id: 'piggyback', icon: '🤝', name: '업기 달인', kind: 'passive', cooldown: 8,
    desc: '말을 업으면 한 번 더 던집니다. (발동 후 8턴 쉼)' },
  { id: 'immune', icon: '🥾', name: '함정 면역', kind: 'passive', cooldown: 2,
    desc: '구덩이·끈끈이 함정에 걸리지 않고, 밟으면 함정을 부숩니다. 부술 때 한 번 더 던집니다. (발동 후 2턴 쉼)' },
  { id: 'gamble', icon: '🎰', name: '승부수', kind: 'active', every: 5, max: 1,
    desc: '5턴마다 1회 충전. 마지막에 나온 결과를 동전으로 승부봅니다. 앞면이면 한 단계 오르고(도→개, 걸→윷) 한 번 더 던지고, 뒷면이면 한 단계 내려가요(도는 그대로).' },
  { id: 'freeze', icon: '❄️', name: '빙결', kind: 'active', every: 2, max: 1,
    desc: '2턴마다 1회 충전(1:1·2:2에선 4턴). 판 위 상대 말 하나를 무작위로 얼립니다. 그 편은 다음 차례에 그 말을 움직일 수 없어요.' },
  { id: 'trapper', icon: '🪤', name: '함정술사', kind: 'active', every: 2, max: 1,
    desc: '2턴마다 1회 충전. 상대 말 앞쪽 1~3칸에 구덩이와 끈끈이를 하나씩 놓습니다. 내 편 말은 걸리지 않고, 한 번 밟히면 사라져요. 판 위에는 최대 4개까지(넘치면 오래된 것부터 사라짐).' },
  { id: 'lightning', icon: '⚡', name: '번개', kind: 'active', every: 5, max: 1,
    desc: '5턴마다 1회 충전(1:1·2:2에선 11턴). 판 위 상대 말 하나(업혔다면 함께)를 처음으로 돌려보냅니다. 방패·안전지대는 못 뚫어요.' },
  { id: 'plunder', icon: '💰', name: '약탈자', kind: 'passive', cooldown: 10,
    desc: '상대 말을 잡으면 그 편이 모아 둔 능동 증강 충전 1개를 없앱니다(카드는 그대로, 나는 얻지 않아요). 없앨 충전이 없으면 대신 한 번 더 던져요. (발동 후 10턴 쉼)' },
  { id: 'reflect', icon: '🪞', name: '반사', kind: 'passive', cooldown: 3,
    desc: '내 편에게 오는 훼방·빙결·번개·돌풍·함정술사, 그리고 상대가 깐 함정을 밟았을 때 한 번 막고 쓴 편에게 두 배로 되돌려 줍니다(번개만 그대로). (발동 후 3턴 쉼)' },
  { id: 'underdog', icon: '🐢', name: '역전의 발판', kind: 'passive',
    desc: '나보다 앞선 편이 있을 때(남은 거리가 더 길 때) 걸·윷·모가 나오면 2칸 더 갑니다. 1등일 땐 쉬어요.' },
  { id: 'savings', icon: '🏦', name: '적금', kind: 'active',
    desc: '방금 나온 도·개·걸 하나를 쓰지 않고 통장에 넣어 둡니다(한 번에 1개). 넣자마자 한 단계 오르고, 내 차례마다 한 단계씩 불어나고(도→개→걸→윷→모, 최대 모), 내 이동 때 아무 때나 꺼내 씁니다. 꺼낸 윷·모로는 한 번 더 던지지 않아요.' },
  { id: 'barricade', icon: '🧱', name: '바리케이드', kind: 'active', every: 2, max: 1,
    desc: '2턴마다 1회 충전. 위협받는 내 말 바로 뒤 칸에 벽을 세웁니다. 내 다음 차례까지 상대 말은 그 칸을 넘지 못하고 멈춰요.' },
  { id: 'supply', icon: '🎁', name: '보급', kind: 'active', every: 4, max: 1,
    desc: '4턴마다 1회 충전. 내 말 앞 1~3칸에 나만 밟을 수 있는 순풍(2칸 더) 또는 기회(한 번 더 던지기) 칸을 놓습니다. 내 차례가 3번 지나도록 안 밟으면 사라져요.' },
  { id: 'tenacity', icon: '🦎', name: '끈질김', kind: 'passive', cooldown: 1,
    desc: '내 편 말이 잡히면 처음으로 가는 대신 3칸 뒤로만 밀려납니다. (발동 후 1턴 쉼)' },
];

const AUG_BY_ID = Object.fromEntries(AUGMENTS.map((a) => [a.id, a]));

/** 판 위 특수 칸 */
const TILES = {
  pit: { icon: '🕳️', name: '구덩이', bad: true, desc: '멈추면 2칸 뒤로' },
  sticky: { icon: '🍯', name: '끈끈이', bad: true, desc: '멈추면 다음 내 편 차례에 못 움직임' },
  wind: { icon: '🍃', name: '순풍', bad: false, desc: '멈추면 2칸 더 앞으로' },
  chance: { icon: '🎁', name: '기회', bad: false, desc: '멈추면 한 번 더 던지기' },
};
const TILE_SET = ['pit', 'pit', 'sticky', 'wind', 'chance'];

/** 증강은 시작할 때 1장 + 내 N번째 차례마다 1장씩 더 고른다 (총 1 + DRAFT_TURNS.length 장) */
const DRAFT_TURNS = [8, 16];
/** 한 번에 보여 주는 후보 수 */
const OFFER_COUNT = 3;
/** '한 번 더 던지기' 계열: 겹치면 한 사람이 연속으로 던져 판이 기울기 때문에 최대 MAX_EXTRA장까지만 */
const EXTRA_THROW = new Set(['gamble', 'doublethrow', 'finisher', 'piggyback', 'hunter', 'revenge', 'immune', 'plunder']);
const MAX_EXTRA = 2;
/** 판 도중에는 줄 수 없는 증강 (시작 때만 의미가 있음) */
const START_ONLY = new Set(['headstart']);

module.exports = { AUGMENTS, AUG_BY_ID, TILES, TILE_SET, DRAFT_TURNS, OFFER_COUNT, EXTRA_THROW, MAX_EXTRA, START_ONLY };

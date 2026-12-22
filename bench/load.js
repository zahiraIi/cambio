/**
 * k6 load test: 25, then 100, four-player rooms. Not yet run.
 *
 *   k6 run -e BASE_URL=https://... -e GAME_TOKEN_SECRET=... bench/load.js
 *
 * Moves are simple but legal, so this measures the server rather than the bots.
 */
import crypto from 'k6/crypto';
import encoding from 'k6/encoding';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/websockets';

const BASE_URL = __ENV.BASE_URL;
const SECRET = __ENV.GAME_TOKEN_SECRET;
const PLAYERS = 4;
const THINK_MS = 1000;
const CAMBIO_AFTER_TURNS = 40;
/** Longer than a match, so a stuck room ends its iteration. */
const GIVE_UP_AFTER_MS = 240_000;

const ackTime = new Trend('move_ack_ms', true);
const errorRate = new Rate('move_errors');
const roomsTested = new Counter('rooms_tested');

/** One virtual user hosts one room and plays all its seats. */
const rooms = (target, startTime) => ({
  executor: 'ramping-vus',
  startVUs: 0,
  startTime,
  stages: [{ duration: '30s', target }, { duration: '3m', target }],
  gracefulStop: '10s',
  gracefulRampDown: '10s',
});

export const options = {
  scenarios: { rooms_25: rooms(25, '0s'), rooms_100: rooms(100, '4m') },
  // Naming a scenario here is what makes k6 report it separately.
  thresholds: Object.fromEntries(['rooms_25', 'rooms_100'].flatMap((scenario) => [
    [`move_ack_ms{scenario:${scenario}}`, ['p(95)>=0']],
    [`move_errors{scenario:${scenario}}`, ['rate<0.01']],
    [`rooms_tested{scenario:${scenario}}`, ['count>0']],
  ])),
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

function token(name) {
  const encode = (value) => encoding.b64encode(JSON.stringify(value), 'rawurl');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    iss: 'cambio-web',
    aud: 'cambio-realtime',
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: name,
    username: name,
    isGuest: true,
    elo: 1200,
    avatarConfig: { bg: 'slate', shape: 'round', eyes: 'dots', accessory: 'none', accent: 'gold' },
    deckFaceTheme: 'classic_ivory',
    cardBackTheme: 'emerald_lattice',
  })}`;
  return `${unsigned}.${crypto.hmac('sha256', SECRET, unsigned, 'base64rawurl')}`;
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'
    .replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

function chooseMove(view) {
  if (view.phase === 'GIVE' && view.give.fromSeatId === view.viewerSeatId) {
    const own = view.seats.find((seat) => seat.seatId === view.viewerSeatId);
    return { type: 'GIVE_CARD', ownSlotIndex: own.slots.findIndex((slot) => slot) };
  }
  if (view.phase === 'INIT_PEEK') {
    const own = view.seats.find((seat) => seat.seatId === view.viewerSeatId);
    const seen = own.slots.filter((slot) => slot.knownByViewer).length;
    return seen < 2 ? { type: 'PEEK_INITIAL', slotIndex: seen } : null;
  }
  if (view.turnSeatId !== view.viewerSeatId) return null;
  if (view.phase === 'DRAW') {
    return { type: !view.cambio && view.turnCount >= CAMBIO_AFTER_TURNS ? 'CALL_CAMBIO' : 'DRAW_DECK' };
  }
  if (view.phase === 'DECIDE') return { type: 'DISCARD_DRAWN', useAbility: false };
  if (view.phase === 'ABILITY') return { type: 'DECLINE_ABILITY' };
  return null;
}

export default function playRoom() {
  const room = `load-${exec.scenario.name}-${exec.vu.idInTest}-${exec.vu.iterationInScenario}`;
  const response = http.post(`${BASE_URL}/rooms`, null, {
    headers: { Authorization: `Bearer ${token(`${room}-0`)}` },
  });
  if (response.status !== 201) {
    errorRate.add(true);
    return;
  }
  roomsTested.add(1);
  const url = `${BASE_URL.replace(/^http/, 'ws')}/rooms/${response.json('roomCode')}/ws`;
  const sockets = [];
  let isDone = false;
  const giveUp = setTimeout(finish, GIVE_UP_AFTER_MS);

  function finish() {
    if (isDone) return;
    isDone = true;
    clearTimeout(giveUp);
    sockets.forEach((socket) => socket.close());
  }

  // Seats are taken one at a time, so the first player hosts.
  function join(index) {
    const name = `${room}-${index}`;
    // k6 ignores the constructor's protocols argument, so the header is set directly.
    const socket = new WebSocket(url, null, {
      headers: { 'Sec-WebSocket-Protocol': `cambio.v1, ${token(name)}` },
    });
    const sentAt = {};
    let view = null;
    let decidedSeq = -1;
    let hasInvitedNext = false;
    sockets.push(socket);

    const send = (move) => {
      const clientCmdId = uuid();
      sentAt[clientCmdId] = Date.now();
      socket.send(JSON.stringify({ ...move, clientCmdId, expectedSeq: view ? view.seq : 0 }));
    };

    socket.addEventListener('open', () => send({ type: 'JOIN_SEAT' }));
    socket.addEventListener('message', (event) => {
      if (isDone) return;
      const message = JSON.parse(event.data);
      if (message.type === 'CMD_ACK') {
        ackTime.add(Date.now() - sentAt[message.clientCmdId]);
        errorRate.add(!message.accepted);
        return;
      }
      if (!message.view) return;
      view = message.view;
      if (view.phase === 'SHOWDOWN') return finish();
      if (view.phase === 'LOBBY') {
        if (!hasInvitedNext && index + 1 < PLAYERS) {
          hasInvitedNext = true;
          join(index + 1);
        }
        if (index === 0 && view.seats.length === PLAYERS) send({ type: 'START_GAME' });
        return;
      }
      const move = chooseMove(view);
      if (!move || decidedSeq === view.seq) return;
      decidedSeq = view.seq;
      setTimeout(() => {
        if (!isDone && view.seq === decidedSeq) send(move);
      }, THINK_MS);
    });
    socket.addEventListener('close', () => {
      if (!isDone) errorRate.add(true);
      finish();
    });
    socket.addEventListener('error', () => {
      if (!isDone) errorRate.add(true);
    });
  }
  join(0);
}

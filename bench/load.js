/**
 * k6 load test of four-player rooms. Not yet run against a deployed server.
 *
 *   k6 run -e BASE_URL=https://... -e GAME_TOKEN_SECRET=... -e ROOMS=25 bench/load.js
 *
 * ROOMS=1, the default, plays a single match. More rooms ramp up, then hold steady, and the
 * `phase:steady` figures leave the ramp out.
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
const ROOMS = Number(__ENV.ROOMS || 1);
const PLAYERS = 4;
const RAMP_MS = 30_000;
const STEADY_MS = 180_000;
const THINK_MS = 1000;
const CAMBIO_AFTER_TURNS = 40;
/** Longer than a match, so a stuck room ends its iteration. */
const GIVE_UP_AFTER_MS = 240_000;

const moveAckTime = new Trend('move_ack_ms', true);
/** Joining and starting, which are not moves. */
const setupAckTime = new Trend('setup_ack_ms', true);
const errorRate = new Rate('move_errors');
const roomsTested = new Counter('rooms_tested');
const roomsFinished = new Counter('rooms_finished');

/** One virtual user hosts one room and plays all its seats. */
const scenario = ROOMS === 1
  ? { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '5m' }
  : {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [{ duration: `${RAMP_MS}ms`, target: ROOMS }, { duration: `${STEADY_MS}ms`, target: ROOMS }],
    gracefulStop: '10s',
  };

export const options = {
  scenarios: { rooms: scenario },
  thresholds: {
    // Always passes. Naming a tag here is what makes k6 report it separately.
    'move_ack_ms{phase:steady}': ['p(95)>=0'],
    move_errors: ['rate<0.01'],
    'move_errors{phase:steady}': ['rate<0.01'],
    rooms_finished: ['count>0'],
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

/** Everything sent once all rooms are open, until the first is stopped. A single room has no ramp. */
function phaseNow() {
  if (ROOMS === 1) return 'steady';
  const elapsedMs = Date.now() - exec.scenario.startTime;
  if (elapsedMs < RAMP_MS) return 'ramp';
  return elapsedMs < RAMP_MS + STEADY_MS ? 'steady' : 'stopping';
}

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
  const room = `load-${ROOMS}-${exec.vu.idInTest}-${exec.vu.iterationInScenario}`;
  const response = http.post(`${BASE_URL}/rooms`, null, {
    headers: { Authorization: `Bearer ${token(`${room}-0`)}` },
  });
  if (response.status !== 201) {
    errorRate.add(true, { phase: phaseNow() });
    return;
  }
  roomsTested.add(1);
  const url = `${BASE_URL.replace(/^http/, 'ws')}/rooms/${response.json('roomCode')}/ws`;
  const sockets = [];
  let isDone = false;
  const giveUp = setTimeout(() => {
    errorRate.add(true, { phase: phaseNow() });
    finish();
  }, GIVE_UP_AFTER_MS);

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
    const sent = {};
    let view = null;
    let isThinking = false;
    let hasInvitedNext = false;
    sockets.push(socket);

    const send = (move) => {
      const clientCmdId = uuid();
      sent[clientCmdId] = { atMs: Date.now(), type: move.type, phase: phaseNow() };
      socket.send(JSON.stringify({ ...move, clientCmdId, expectedSeq: view ? view.seq : 0 }));
    };

    socket.addEventListener('open', () => send({ type: 'JOIN_SEAT' }));
    socket.addEventListener('message', (event) => {
      if (isDone) return;
      const message = JSON.parse(event.data);
      if (message.type === 'CMD_ACK') {
        const { atMs, type, phase } = sent[message.clientCmdId];
        const ackTime = type === 'JOIN_SEAT' || type === 'START_GAME' ? setupAckTime : moveAckTime;
        ackTime.add(Date.now() - atMs, { phase });
        errorRate.add(!message.accepted, { phase });
        return;
      }
      if (!message.view) return;
      view = message.view;
      if (view.phase === 'SHOWDOWN') {
        roomsFinished.add(1);
        return finish();
      }
      if (view.phase === 'LOBBY') {
        if (!hasInvitedNext && index + 1 < PLAYERS) {
          hasInvitedNext = true;
          join(index + 1);
        }
        if (index === 0 && view.seats.length === PLAYERS) send({ type: 'START_GAME' });
        return;
      }
      // One move at a time, chosen from the latest view, as others peek while this player thinks.
      if (isThinking || !chooseMove(view)) return;
      isThinking = true;
      setTimeout(() => {
        isThinking = false;
        const move = isDone ? null : chooseMove(view);
        if (move) send(move);
      }, THINK_MS);
    });
    socket.addEventListener('close', () => {
      if (!isDone) errorRate.add(true, { phase: phaseNow() });
      finish();
    });
    socket.addEventListener('error', () => {
      if (!isDone) errorRate.add(true, { phase: phaseNow() });
    });
  }
  join(0);
}

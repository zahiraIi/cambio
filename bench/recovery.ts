/**
 * Plays whole matches against a local server while killing it, and proves nothing is lost.
 *
 * Every accepted command and every timeout advances a match's `seq` by exactly one. So in a
 * finished match each `seq` must belong to one accepted command or one logged timeout: a lost
 * command would leave two sharing a `seq`, and one applied twice would leave a `seq` unclaimed.
 *
 * Just before each kill, players stop hearing the server, so some moves are saved but their replies
 * are lost. Sending such a move again must return the original reply.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { BotAction, BotMemory, MoveLogEntry, S2C, SeatView } from '@cambio/engine';
import { DRAW_MS, decideSnap, decideTurn, observe, S2CSchema } from '@cambio/engine';
import { gameToken } from './token.ts';

const MATCHES = 40;
const PLAYERS = 4;
/** Seconds after play begins. The first lands while cards are being memorised. */
const KILL_AT_SECONDS = [4, 12, 18, 24, 30];
/** Moves are held this long, then released together just before each kill. */
const HOLD_MS = 800;
/** How many replies are lost before each kill lands, to catch the other commands at different stages. */
const LOSE_REPLIES = [1, 4, 8, 12, 16];
const GIVE_UP_AFTER_MS = 150_000;
const THINK_MS = [300, 700] as const;

const TOKEN_SECRET = randomUUID();
const WEBHOOK_SECRET = randomUUID();
const APP = fileURLToPath(new URL('../apps/realtime/', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'cambio-recovery-'));
const startedAt = Date.now();
const isOver = () => Date.now() - startedAt > GIVE_UP_AFTER_MS;
const think = () => sleep(THINK_MS[0] + Math.random() * (THINK_MS[1] - THINK_MS[0]));

const stats = {
  commandsAccepted: 0, duplicatesSent: 0, duplicatesAnswered: 0,
  repliesLost: 0, repliesRecoveredAfterRestart: 0, reconnects: 0,
};

// ------------------------------------------------------------------- results

const results = new Map<string, { body: string; deliveries: number }>();
const badResults: string[] = [];
const receiver = createServer((request, response) => {
  let body = '';
  request.setEncoding('utf8').on('data', (part: string) => {
    body += part;
  }).on('end', () => {
    const signature = createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
    const { matchId } = JSON.parse(body) as { matchId: string };
    const earlier = results.get(matchId);
    if (request.headers['x-cambio-signature'] !== signature) badResults.push(`${matchId}: bad signature`);
    else if (earlier && earlier.body !== body) badResults.push(`${matchId}: two different results`);
    else results.set(matchId, { body, deliveries: (earlier?.deliveries ?? 0) + 1 });
    response.writeHead(204).end();
  });
});

// -------------------------------------------------------------------- server

let server: ChildProcess;
let port = 0;
let serverOutput = '';
/** Counts servers, so that a socket can tell which one it belongs to. */
let serverNumber = 0;
/** Players hear nothing more from this server, or any before it. */
let unheardServer = -1;

async function startServer(): Promise<void> {
  serverNumber++;
  const webApiUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
  // Its own process group, so that killing it takes the runtime down too.
  server = spawn(join(APP, 'node_modules/.bin/wrangler'), [
    'dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0', '--log-level', 'warn',
    '--show-interactive-dev-session=false', '--persist-to', join(scratch, 'state'),
    '--env-file', join(scratch, 'env'), '--var', `WEB_API_URL:${webApiUrl}`,
  ], { cwd: APP, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const keep = (part: Buffer) => {
    serverOutput = (serverOutput + part.toString()).slice(-4000);
  };
  server.stdout!.on('data', keep);
  server.stderr!.on('data', keep);
  for (let i = 0; i < 300; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/`);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`the server did not start\n${serverOutput}`);
}

async function killServer(): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  process.kill(-server.pid!, 'SIGKILL');
  await exited;
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const free = (probe.address() as AddressInfo).port;
  probe.close();
  await once(probe, 'close');
  return free;
}

// ------------------------------------------------------------------- players

type Ack = Extract<S2C, { type: 'CMD_ACK' }>;

class Match {
  /** Which command each `seq` belongs to. */
  readonly claimed = new Map<number, string>();
  readonly timeouts = new Set<number>();
  readonly problems: string[] = [];
  final: SeatView | null = null;
  private readonly looks = new Map<number, number>();
  private readonly turnsBegan = new Map<number, number>();
  readonly name: string;
  readonly code: string;

  constructor(name: string, code: string) {
    this.name = name;
    this.code = code;
  }

  read(entries: MoveLogEntry[]): void {
    for (const entry of entries) {
      if (entry.timedOut || entry.type === 'TURNS_BEGAN') this.timeouts.add(entry.seq);
    }
  }

  /** A look at a card that runs out leaves nothing in the public log, but the server's own times show it. */
  watch(view: SeatView): void {
    if (view.ability?.ability === 'LOOKING') this.looks.set(view.seq, view.deadlineMs!);
    if (view.phase === 'DRAW') this.turnsBegan.set(view.seq, view.deadlineMs! - DRAW_MS);
  }

  private lookRanOut(seq: number): boolean {
    const [until, next] = [this.looks.get(seq - 1), this.turnsBegan.get(seq)];
    return until !== undefined && next !== undefined && next >= until;
  }

  claim(seq: number, clientCmdId: string): void {
    const owner = this.claimed.get(seq);
    if (owner && owner !== clientCmdId) this.problems.push(`seq ${seq} belongs to two commands`);
    this.claimed.set(seq, clientCmdId);
  }

  audit(): string[] {
    if (!this.final) return [...this.problems, 'did not finish'];
    const { seq: last, matchId } = this.final;
    for (let seq = 1; seq <= last; seq++) {
      if (!this.claimed.has(seq) && this.lookRanOut(seq)) this.timeouts.add(seq);
      if (this.claimed.has(seq) === this.timeouts.has(seq)) {
        this.problems.push(`seq ${seq} has ${this.claimed.has(seq) ? 'two causes' : 'no known cause'}`);
      }
    }
    if (Math.max(...this.claimed.keys()) > last) this.problems.push('an accepted command is missing');
    if (!results.has(matchId)) this.problems.push('its result never arrived');
    return this.problems;
  }
}

let commandsSent = 0;
let isHolding = false;

class Player {
  view: SeatView | null = null;
  private socket: WebSocket | null = null;
  private memory: BotMemory = {};
  private consideredDiscard: number | null = null;
  private readonly replies = new Map<string, Ack>();
  /** Accepted, but the player was not told. */
  private readonly lostReplies = new Map<string, Ack>();
  private isStopped = false;
  private readonly match: Match;
  private readonly name: string;

  constructor(match: Match, name: string) {
    this.match = match;
    this.name = name;
  }

  async play(isHost: boolean, everyoneSeated: () => boolean): Promise<void> {
    void this.stayConnected();
    await this.send({ type: 'JOIN_SEAT' });
    if (isHost) {
      await until(everyoneSeated);
      await this.send({ type: 'START_GAME' });
    }
    while (this.view?.phase !== 'SHOWDOWN' && !isOver()) {
      const action = this.view && this.choose(this.view);
      if (!action) {
        await sleep(25);
        continue;
      }
      const { seq } = this.view!;
      await think();
      while (isHolding) await sleep(1);
      // Only move on what is still in front of us, as a person would.
      if (this.view!.seq === seq) await this.send(action);
    }
    if (this.view?.phase === 'SHOWDOWN') this.match.final = this.view;
    this.isStopped = true;
    this.socket?.close();
  }

  private choose(view: SeatView): BotAction | null {
    if (view.snap?.open && view.snap.discardSeq !== this.consideredDiscard) {
      this.consideredDiscard = view.snap.discardSeq;
      const snap = decideSnap(view, this.memory, 'tactical', Math.random);
      if (snap) return snap;
    }
    return decideTurn(view, this.memory);
  }

  /** Sends one command until it is answered, across any number of restarts. */
  private async send(action: BotAction | { type: 'JOIN_SEAT' | 'START_GAME' }): Promise<void> {
    const clientCmdId = randomUUID();
    const text = JSON.stringify({ ...action, clientCmdId, expectedSeq: this.view?.seq ?? 0 });
    const copies = ++commandsSent % 10 === 0 ? 3 : 1;
    let sentOn: WebSocket | null = null;
    while (!isOver()) {
      const reply = this.replies.get(clientCmdId);
      if (reply?.accepted) {
        stats.commandsAccepted++;
        this.match.claim(reply.seq, clientCmdId);
        return;
      }
      if (reply) {
        // Someone else moved first. Joining does not depend on that, so join again.
        return action.type === 'JOIN_SEAT' ? this.send(action) : undefined;
      }
      const { socket } = this;
      if (socket?.readyState === WebSocket.OPEN && socket !== sentOn) {
        if (sentOn === null) stats.duplicatesSent += copies - 1;
        for (let i = 0; i < (sentOn ? 1 : copies); i++) socket.send(text);
        sentOn = socket;
      }
      await sleep(10);
    }
  }

  private async stayConnected(): Promise<void> {
    let failures = 0;
    for (let connections = 0; !this.isStopped && !isOver();) {
      const connectedTo = serverNumber;
      const socket = new WebSocket(
        `ws://127.0.0.1:${port}/rooms/${this.match.code}/ws`, ['cambio.v1', gameToken(this.name, TOKEN_SECRET)],
      );
      const closed = new Promise<void>((resolve) => {
        socket.addEventListener('close', (event) => {
          if (event.code >= 4000) this.match.problems.push(`${this.name} was refused with ${event.code}`);
          resolve();
        });
        socket.addEventListener('error', () => resolve());
      });
      socket.addEventListener('open', () => {
        failures = 0;
        if (connections++ > 0) stats.reconnects++;
        this.socket = socket;
      });
      socket.addEventListener('message', (event) => this.receive(event.data as string, connectedTo <= unheardServer));
      await closed;
      await sleep(Math.min(2000, 100 * 2 ** failures++) * (0.5 + Math.random() / 2));
    }
  }

  private receive(text: string, isUnheard: boolean): void {
    const message = S2CSchema.parse(JSON.parse(text));
    if (message.type === 'CMD_ACK') return isUnheard ? this.loseReply(message) : this.receiveReply(message);
    if (message.type !== 'STATE_PATCH' && message.type !== 'STATE_SNAPSHOT') return;
    // The audit still needs what the player misses.
    this.match.watch(message.view);
    this.match.read(message.type === 'STATE_PATCH' ? message.events : message.recentLog);
    if (isUnheard) return;
    if (this.view && message.seq < this.view.seq) {
      this.match.problems.push(`${this.name} saw seq go from ${this.view.seq} back to ${message.seq}`);
    }
    this.view = message.view;
    this.memory = observe(this.memory, message.view, 'tactical', Math.random);
  }

  private loseReply(reply: Ack): void {
    if (!reply.accepted || this.replies.has(reply.clientCmdId) || this.lostReplies.has(reply.clientCmdId)) return;
    this.lostReplies.set(reply.clientCmdId, reply);
    stats.repliesLost++;
  }

  private receiveReply(reply: Ack): void {
    const first = this.replies.get(reply.clientCmdId);
    if (!first) {
      const lost = this.lostReplies.get(reply.clientCmdId);
      if (lost && !(reply.deduped && reply.accepted && reply.seq === lost.seq)) {
        this.match.problems.push(`${this.name} got a different reply to a move saved before a restart`);
      }
      // Saved before the server died, though the player never heard.
      if (reply.deduped) stats.repliesRecoveredAfterRestart++;
      this.replies.set(reply.clientCmdId, reply);
      return;
    }
    stats.duplicatesAnswered++;
    if (!reply.deduped || reply.accepted !== first.accepted || reply.seq !== first.seq) {
      this.match.problems.push(`${this.name} got two different replies to one command`);
    }
  }
}

async function until(check: () => boolean): Promise<void> {
  while (!check() && !isOver()) await sleep(25);
}

async function playMatch(index: number): Promise<Match> {
  const name = `match-${index}`;
  const response = await fetch(`http://127.0.0.1:${port}/rooms`, {
    method: 'POST', headers: { Authorization: `Bearer ${gameToken(name, TOKEN_SECRET)}` },
  });
  const match = new Match(name, (await response.json() as { roomCode: string }).roomCode);
  matches.push(match);
  const players = Array.from({ length: PLAYERS }, (_, i) => new Player(match, `${name}-player-${i}`));
  const everyoneSeated = () => players[0]!.view?.seats.length === PLAYERS;
  // The host must hold the first seat.
  const host = players[0]!.play(true, everyoneSeated);
  await until(() => players[0]!.view !== null);
  await Promise.all([host, ...players.slice(1).map((player) => player.play(false, everyoneSeated))]);
  return match;
}

// ----------------------------------------------------------------------- run

const matches: Match[] = [];
const killedMidMatch: number[] = [];
const repliesLostAtEachKill: number[] = [];
try {
  writeFileSync(join(scratch, 'env'), `GAME_TOKEN_SECRET=${TOKEN_SECRET}\nWEBHOOK_SECRET=${WEBHOOK_SECRET}\n`);
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  port = await freePort();
  await startServer();

  const playing = Promise.all(Array.from({ length: MATCHES }, (_, i) => playMatch(i)));
  playing.catch(() => {});
  const playStartedAt = Date.now();
  for (const [i, seconds] of KILL_AT_SECONDS.entries()) {
    await sleep(Math.max(0, playStartedAt + seconds * 1000 - Date.now()));
    isHolding = true;
    await sleep(HOLD_MS);
    const lostBefore = stats.repliesLost;
    unheardServer = serverNumber;
    isHolding = false;
    const killBy = Date.now() + 2000;
    while (stats.repliesLost - lostBefore < LOSE_REPLIES[i]! && Date.now() < killBy) await sleep(1);
    killedMidMatch.push(matches.filter((match) => !match.final).length);
    await killServer();
    repliesLostAtEachKill.push(stats.repliesLost - lostBefore);
    await startServer();
  }
  await playing;
  const deliveryDeadline = Date.now() + 20_000;
  while (results.size < MATCHES && Date.now() < deliveryDeadline) await sleep(100);

  const failed = matches.flatMap((match) => {
    const problems = match.audit();
    return problems.length > 0 ? [{ match: match.name, problems: problems.slice(0, 5) }] : [];
  });
  const report = {
    attempted: MATCHES,
    recovered: MATCHES - failed.length,
    playersPerMatch: PLAYERS,
    serverKills: KILL_AT_SECONDS.length,
    matchesInProgressAtEachKill: killedMidMatch,
    repliesLostAtEachKill,
    ...stats,
    timeouts: matches.reduce((sum, match) => sum + match.timeouts.size, 0),
    resultsReceived: results.size,
    resultsDeliveredMoreThanOnce: [...results.values()].filter((result) => result.deliveries > 1).length,
    seconds: Math.round((Date.now() - startedAt) / 1000),
  };
  mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
  writeFileSync(new URL('./results/recovery.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
  console.log(report);
  console.log(`recovered / attempted: ${report.recovered} / ${report.attempted}`);
  const isEveryReplyRecovered = !repliesLostAtEachKill.includes(0)
    && stats.repliesRecoveredAfterRestart >= stats.repliesLost;
  if (failed.length > 0 || badResults.length > 0 || !isEveryReplyRecovered) {
    console.error(JSON.stringify({ failed, badResults, isEveryReplyRecovered }, null, 2), `\n${serverOutput}`);
    process.exitCode = 1;
  }
} finally {
  await killServer();
  receiver.closeAllConnections();
  receiver.close();
  rmSync(scratch, { recursive: true, force: true });
}

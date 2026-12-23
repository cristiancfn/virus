import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import type { Socket as ClientSocket } from 'socket.io-client';
import type {
  Card,
  CardColor,
  ClientGameStateDTO,
  ClientToServerEvents,
  GameState,
  OrganSlot,
  PlayCardTarget,
  RoomJoinedSuccessPayload,
  ServerToClientEvents,
  TreatmentType,
} from '@virus/shared';
import { computeOrganStatus } from '../src/engine';
import { createVirusServer } from '../src/index';
import type { VirusServerInstance } from '../src/index';

// ---------------------------------------------------------------------------
// Infraestructura: servidor real + sockets reales (socket.io-client)
// ---------------------------------------------------------------------------

type Client = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

interface Seat {
  name: string;
  client: Client;
  info: RoomJoinedSuccessPayload;
}

const servers: VirusServerInstance[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  for (const s of servers.splice(0)) {
    await s.close();
    await new Promise<void>((resolve) => s.httpServer.close(() => resolve()));
  }
});

function waitFor<E extends keyof ServerToClientEvents>(
  c: Client,
  event: E,
  predicate: (payload: Parameters<ServerToClientEvents[E]>[0]) => boolean,
  timeoutMs = 3_000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (c as any).off(event, listener);
      reject(new Error(`timeout waiting for ${event} matching predicate`));
    }, timeoutMs);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listener = (payload: any): void => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (c as any).off(event, listener);
      resolve(payload);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (c as any).on(event, listener);
  });
}

const syncOf = (seat: Seat, predicate: (dto: ClientGameStateDTO) => boolean, timeoutMs?: number) =>
  waitFor(seat.client, 'game:state_sync', predicate, timeoutMs);
const errorOf = (seat: Seat, code: string) =>
  waitFor(seat.client, 'game:action_error', (e) => e.code === code);

interface Game {
  server: VirusServerInstance;
  roomId: string;
  seats: Seat[];
  /** Estado interno del servidor (solo para preparar escenarios deterministas en tests). */
  state: () => GameState;
}

/** Sala con `n` jugadores (host = seats[0], primero en jugar), partida VIRUS_2 ya iniciada. */
async function setupGame(n: number, reactionTimeoutMs = 5_000): Promise<Game> {
  const server = createVirusServer('*', { reactionTimeoutMs });
  servers.push(server);
  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const url = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;

  const names = ['A', 'B', 'C', 'D'].slice(0, n);
  const seats: Seat[] = [];
  for (const name of names) {
    const client: Client = connect(url, { transports: ['websocket'], forceNew: true });
    clients.push(client);
    await new Promise<void>((resolve) => client.on('connect', resolve));
    const joined = waitFor(client, 'room:joined_success', () => true);
    if (seats.length === 0) {
      client.emit('room:create', { nickname: `Jugador${name}`, expansions: ['VIRUS_2'] });
    } else {
      client.emit('room:join', { roomId: seats[0]!.info.roomId, nickname: `Jugador${name}` });
    }
    seats.push({ name, client, info: await joined });
  }

  const roomId = seats[0]!.info.roomId;
  const started = seats.map((s) => syncOf(s, () => true));
  seats[0]!.client.emit('game:start', { roomId });
  await Promise.all(started);

  return {
    server,
    roomId,
    seats,
    state: () => server.rooms.getRoom(roomId)!.state,
  };
}

// ---------------------------------------------------------------------------
// Cartas y escenarios
// ---------------------------------------------------------------------------

let uid = 0;
const mk = (
  type: Card['type'],
  color: CardColor,
  treatmentType: TreatmentType | null,
  id: string,
): Card => ({ id, type, color, variant: 'NORMAL', treatmentType, name: id });
const organ = (color: CardColor, id: string) => mk('ORGAN', color, null, id);
const virus = (color: CardColor, id: string) => mk('VIRUS', color, null, id);
const treat = (t: TreatmentType, id: string) => mk('TREATMENT', 'NONE', t, id);
const hazmat = (id: string) => treat('HAZMAT_SUIT', id);
const filler = (n: number): Card[] =>
  Array.from({ length: n }, () => virus('RED', `sock-filler-${++uid}`));
const slot = (slotId: string, color: CardColor, modifiers: Card[] = []): OrganSlot => ({
  slotId,
  organCard: organ(color, `organ-${slotId}`),
  modifiers,
  status: computeOrganStatus(modifiers),
});

/** Fija mano y cuerpo de un jugador directamente en el estado del servidor. */
function arrange(game: Game, seat: Seat, spec: { hand?: Card[]; body?: OrganSlot[] }): void {
  const p = game.state().players.find((x) => x.playerId === seat.info.playerId)!;
  if (spec.hand) p.hand = spec.hand;
  if (spec.body) p.body = spec.body;
}

const ids = (cards: Card[]) => cards.map((c) => c.id);

function playCard(game: Game, seat: Seat, card: Card, target: PlayCardTarget = null): void {
  seat.client.emit('game:action', {
    roomId: game.roomId,
    playerId: seat.info.playerId,
    actionType: 'PLAY_CARD',
    payload: { cardId: card.id, target },
  });
}
const discardCard = (game: Game, seat: Seat, card: Card): void => {
  seat.client.emit('game:action', {
    roomId: game.roomId,
    playerId: seat.info.playerId,
    actionType: 'DISCARD',
    payload: { cardIds: [card.id] },
  });
};
const endTurn = (game: Game, seat: Seat): void => {
  seat.client.emit('game:action', {
    roomId: game.roomId,
    playerId: seat.info.playerId,
    actionType: 'END_TURN',
  });
};
const react = (game: Game, seat: Seat, useHazmat: boolean, cardId?: string): void => {
  seat.client.emit('game:reaction', {
    roomId: game.roomId,
    useHazmat,
    ...(cardId ? { cardId } : {}),
  });
};

// ---------------------------------------------------------------------------
// SECOND_OPINION
// ---------------------------------------------------------------------------

describe('SECOND_OPINION (sockets)', () => {
  async function swapped() {
    const g = await setupGame(2);
    const [a, b] = g.seats as [Seat, Seat];
    const so = treat('SECOND_OPINION', 'so');
    const o1 = organ('RED', 'a-o1');
    const v1 = virus('BLUE', 'a-v1');
    const b1 = organ('GREEN', 'b-o1');
    const b2 = organ('BLUE', 'b-o2');
    const b3 = virus('YELLOW', 'b-v3');
    arrange(g, a, { hand: [so, o1, v1] });
    arrange(g, b, { hand: [b1, b2, b3] });

    const aSync = syncOf(a, (d) => d.turnSubPhase === 'POST_SECOND_OPINION');
    const bSync = syncOf(b, (d) => d.turnSubPhase === 'POST_SECOND_OPINION');
    playCard(g, a, so, { targetPlayerId: b.info.playerId });
    return { g, a, b, so, o1, v1, b1, b2, b3, aDto: await aSync, bDto: await bSync };
  }

  it('intercambia las manos, abre POST_SECOND_OPINION y bloquea DISCARD', async () => {
    const { g, a, b, aDto, bDto, b1, b2, b3, o1, v1 } = await swapped();

    expect(ids(aDto.me.hand)).toEqual(ids([b1, b2, b3]));
    expect(aDto.remainingPlays).toBe(1);
    expect(aDto.turnState.isMyTurn).toBe(true);
    expect(aDto.opponents[0]?.handCount).toBe(2);
    expect(ids(bDto.me.hand)).toEqual(ids([o1, v1]));
    expect(aDto.decks.topDiscardCard?.id).toBe('so');

    const err = errorOf(a, 'DISCARD_NOT_ALLOWED');
    discardCard(g, a, b3);
    await err;
    expect(g.state().turnSubPhase).toBe('POST_SECOND_OPINION');
    expect(b.client.connected).toBe(true);
  });

  it('jugar 1 carta recibida cierra el turno: A repone a 3 y B conserva las cartas recibidas', async () => {
    const { g, a, b, b1, o1, v1 } = await swapped();
    const aNext = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    const bNext = syncOf(b, (d) => d.turnState.isMyTurn);
    playCard(g, a, b1);

    const aDto = await aNext;
    expect(aDto.turnSubPhase).toBeUndefined();
    expect(aDto.me.hand).toHaveLength(3);
    expect(aDto.me.body.map((s) => s.slotId)).toEqual(['slot-b-o1']);
    const bDto = await bNext;
    expect(ids(bDto.me.hand)).toEqual(ids([o1, v1]));
  });

  it('END_TURN cierra la sub-fase reponiendo a 3', async () => {
    const { g, a, b } = await swapped();
    const aNext = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    endTurn(g, a);
    const dto = await aNext;
    expect(dto.me.hand).toHaveLength(3);
    expect(dto.turnSubPhase).toBeUndefined();
    expect(dto.lastActionLog?.actionType).toBe('END_TURN');
  });
});

// ---------------------------------------------------------------------------
// OVERTIME
// ---------------------------------------------------------------------------

describe('OVERTIME (sockets)', () => {
  async function overtime() {
    const g = await setupGame(2);
    const [a, b] = g.seats as [Seat, Seat];
    const ot = treat('OVERTIME', 'ot');
    const o1 = organ('RED', 'a-o1');
    const o2 = organ('GREEN', 'a-o2');
    arrange(g, a, { hand: [ot, o1, o2] });

    const aSync = syncOf(a, (d) => d.turnSubPhase === 'OVERTIME');
    playCard(g, a, ot);
    return { g, a, b, ot, o1, o2, dto: await aSync };
  }

  it('activa OVERTIME con 2 jugadas y bloquea DISCARD', async () => {
    const { g, a, dto, o1 } = await overtime();
    expect(dto.remainingPlays).toBe(2);
    expect(dto.me.hand).toHaveLength(2);
    expect(dto.turnState.isMyTurn).toBe(true);

    const err = errorOf(a, 'DISCARD_NOT_ALLOWED');
    discardCard(g, a, o1);
    await err;
  });

  it('juega 2 cartas seguidas sin robar en medio y luego pasa el turno', async () => {
    const { g, a, b, o1, o2 } = await overtime();
    const drawBefore = g.state().decks.drawPile.length;

    const mid = syncOf(a, (d) => d.me.body.length === 1);
    playCard(g, a, o1);
    const midDto = await mid;
    expect(midDto.turnSubPhase).toBe('OVERTIME');
    expect(midDto.remainingPlays).toBe(1);
    expect(midDto.me.hand).toHaveLength(1);
    expect(midDto.decks.drawPileCount).toBe(drawBefore); // sin robo entre jugadas
    expect(midDto.turnState.currentPlayerId).toBe(a.info.playerId);

    const done = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    playCard(g, a, o2);
    const doneDto = await done;
    expect(doneDto.me.body).toHaveLength(2);
    expect(doneDto.me.hand).toHaveLength(3);
    expect(doneDto.turnSubPhase).toBeUndefined();
    expect(doneDto.remainingPlays).toBeUndefined();
  });

  it('END_TURN cierra anticipadamente el turno', async () => {
    const { g, a, b, o1 } = await overtime();
    const mid = syncOf(a, (d) => d.me.body.length === 1);
    playCard(g, a, o1);
    await mid;

    const done = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    endTurn(g, a);
    const dto = await done;
    expect(dto.me.hand).toHaveLength(3);
    expect(dto.turnSubPhase).toBeUndefined();
    expect(dto.me.body).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// HAZMAT_SUIT contra ataques dirigidos
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT contra ataque dirigido (sockets)', () => {
  const hit = (seat: Seat, slotId: string) => ({
    targetPlayerId: seat.info.playerId,
    targetSlotId: slotId,
  });

  it('abre la ventana con vistas privadas; el defensor no roba y el atacante debe redirigir (autoinfección)', async () => {
    const g = await setupGame(3);
    const [a, b, c] = g.seats as [Seat, Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });
    arrange(g, c, { hand: filler(3) });

    const pendingOf = (s: Seat) => syncOf(s, (d) => d.pendingReaction !== undefined);
    const [pa, pb, pc] = [pendingOf(a), pendingOf(b), pendingOf(c)];
    playCard(g, a, atk, hit(b, 'b-red'));
    const [aDto, bDto, cDto] = [await pa, await pb, await pc];

    // El defensor ve el detalle...
    expect(bDto.pendingReaction).toMatchObject({
      canReact: true,
      defenderIds: [b.info.playerId],
      target: hit(b, 'b-red'),
    });
    // ...atacante y espectador solo el resumen, sin defenderIds.
    for (const dto of [aDto, cDto]) {
      expect(dto.pendingReaction).toMatchObject({ canReact: false, attackerId: a.info.playerId });
      expect(dto.pendingReaction?.attackCard.id).toBe('atk');
      expect(typeof dto.pendingReaction?.expiresAt).toBe('number');
      expect(JSON.stringify(dto)).not.toContain('defenderIds');
    }
    expect(aDto.me.hand).toHaveLength(2); // la carta atacante salió temporalmente de la mano
    expect(aDto.turnState.currentPlayerId).toBe(a.info.playerId);

    // Un jugador que no es defensor no puede reaccionar; el atacante no puede actuar en pausa.
    const notDefender = errorOf(c, 'NOT_A_DEFENDER');
    react(g, c, true);
    await notDefender;
    const paused = errorOf(a, 'REACTION_PENDING');
    endTurn(g, a);
    await paused;

    const aRedirect = syncOf(a, (d) => d.turnSubPhase === 'MUST_REDIRECT');
    const bAfter = syncOf(b, (d) => d.turnSubPhase === 'MUST_REDIRECT');
    react(g, b, true);
    const redirectDto = await aRedirect;
    expect(redirectDto.pendingReaction).toBeUndefined();
    expect(redirectDto.pendingRedirect).toEqual({
      card: expect.objectContaining({ id: 'atk' }),
      excludedPlayerIds: [b.info.playerId],
      isRedirected: true,
    });
    expect(redirectDto.me.hand).toHaveLength(3);
    expect(ids(redirectDto.me.hand)).toContain('atk');

    const bDtoAfter = await bAfter;
    expect(bDtoAfter.me.hand).toHaveLength(2); // el defensor NO robó
    expect(ids(bDtoAfter.me.hand)).not.toContain('hz-b');
    expect(bDtoAfter.decks.discardPileCount).toBeGreaterThanOrEqual(1);
    expect(bDtoAfter.me.body[0]?.status).toBe('HEALTHY');

    // La única opción válida es su propio órgano (autoinfección); el excluido se rechaza.
    const excluded = errorOf(a, 'EXCLUDED_TARGET');
    playCard(g, a, atk, hit(b, 'b-red'));
    await excluded;

    const aDone = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    playCard(g, a, atk, hit(a, 'a-red'));
    const doneDto = await aDone;
    expect(doneDto.me.body[0]?.status).toBe('INFECTED');
    expect(doneDto.turnSubPhase).toBeUndefined();
    expect(doneDto.pendingRedirect).toBeUndefined();
    expect(doneDto.pendingReaction).toBeUndefined();
  });

  it('sin otro objetivo válido la carta se anula (descarte sin efecto) y el turno continúa', async () => {
    const g = await setupGame(2);
    const [a, b] = g.seats as [Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });

    const pending = syncOf(b, (d) => d.pendingReaction?.canReact === true);
    playCard(g, a, atk, hit(b, 'b-red'));
    await pending;

    const aDone = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    const bDone = syncOf(b, (d) => d.turnState.isMyTurn);
    react(g, b, true);
    const aDto = await aDone;
    const bDto = await bDone;

    expect(aDto.turnSubPhase).toBeUndefined();
    expect(aDto.pendingRedirect).toBeUndefined();
    expect(aDto.me.hand).toHaveLength(3);
    expect(aDto.decks.discardPileCount).toBe(2); // traje + atacante
    expect(bDto.decks.topDiscardCard?.id).toBe('atk');
    expect(bDto.me.hand).toHaveLength(2);
    expect(bDto.me.body[0]?.status).toBe('HEALTHY');
  });

  it('defensas encadenadas: B y C se protegen en serie y A solo puede redirigir a D', async () => {
    const g = await setupGame(4);
    const [a, b, c, d] = g.seats as [Seat, Seat, Seat, Seat];
    const tot = treat('TRICK_OR_TREAT', 'tot');
    arrange(g, a, { hand: [tot, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)] });
    arrange(g, c, { hand: [hazmat('hz-c'), ...filler(2)] });
    arrange(g, d, { hand: filler(3) });

    const bPending = syncOf(b, (s) => s.pendingReaction?.canReact === true);
    playCard(g, a, tot, { targetPlayerId: b.info.playerId });
    await bPending;

    const redirect1 = syncOf(a, (s) => s.turnSubPhase === 'MUST_REDIRECT');
    react(g, b, true);
    expect((await redirect1).pendingRedirect?.excludedPlayerIds).toEqual([b.info.playerId]);

    // Redirige hacia C (con traje): se abre una nueva ventana conservando los excluidos.
    const cPending = syncOf(c, (s) => s.pendingReaction?.canReact === true);
    const aWatch = syncOf(a, (s) => s.pendingReaction?.isRedirected === true);
    playCard(g, a, tot, { targetPlayerId: c.info.playerId });
    const cDto = await cPending;
    expect(cDto.pendingReaction).toMatchObject({ canReact: true, isRedirected: true });
    expect((await aWatch).pendingReaction).toMatchObject({ canReact: false, isRedirected: true });
    expect(g.state().pendingReaction?.excludedPlayerIds).toEqual([b.info.playerId]);

    const redirect2 = syncOf(a, (s) => s.pendingRedirect?.excludedPlayerIds.length === 2);
    react(g, c, true);
    const dto2 = await redirect2;
    expect(dto2.turnSubPhase).toBe('MUST_REDIRECT');
    expect(dto2.pendingRedirect?.excludedPlayerIds).toEqual([b.info.playerId, c.info.playerId]);

    // B y C están excluidos; D es el único destino válido.
    const excluded = errorOf(a, 'EXCLUDED_TARGET');
    playCard(g, a, tot, { targetPlayerId: b.info.playerId });
    await excluded;

    const aDone = syncOf(a, (s) => s.turnState.currentPlayerId === b.info.playerId);
    playCard(g, a, tot, { targetPlayerId: d.info.playerId });
    const doneDto = await aDone;
    expect(doneDto.pendingRedirect).toBeUndefined();
    expect(doneDto.pendingReaction).toBeUndefined();
    expect(
      g.state().players.find((p) => p.playerId === d.info.playerId)!.trickOrTreatCard?.id,
    ).toBe('tot');
  });

  it('3 jugadores: si B y C se protegen en cadena y no quedan objetivos, la carta se descarta sin efecto', async () => {
    const g = await setupGame(3);
    const [a, b, c] = g.seats as [Seat, Seat, Seat];
    const tot = treat('TRICK_OR_TREAT', 'tot');
    arrange(g, a, { hand: [tot, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)] });
    arrange(g, c, { hand: [hazmat('hz-c'), ...filler(2)] });

    const bPending = syncOf(b, (s) => s.pendingReaction?.canReact === true);
    playCard(g, a, tot, { targetPlayerId: b.info.playerId });
    await bPending;
    const redirect = syncOf(a, (s) => s.turnSubPhase === 'MUST_REDIRECT');
    react(g, b, true);
    await redirect;

    const cPending = syncOf(c, (s) => s.pendingReaction?.canReact === true);
    playCard(g, a, tot, { targetPlayerId: c.info.playerId });
    await cPending;

    const aDone = syncOf(a, (s) => s.turnState.currentPlayerId === b.info.playerId);
    react(g, c, true);
    const aDto = await aDone;
    expect(aDto.turnSubPhase).toBeUndefined();
    expect(aDto.pendingRedirect).toBeUndefined();
    expect(aDto.pendingReaction).toBeUndefined();
    expect(aDto.me.hand).toHaveLength(3);
    expect(aDto.decks.discardPileCount).toBe(3); // 2 trajes + carta atacante
    expect(aDto.decks.topDiscardCard?.id).toBe('tot');
    for (const p of g.state().players) expect(p.trickOrTreatCard).toBeNull();
  });

  it('3 jugadores: tras la cadena B → C, A se autoinfecta sin abrir reacción aunque tenga HAZMAT_SUIT', async () => {
    const g = await setupGame(3);
    const [a, b, c] = g.seats as [Seat, Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, hazmat('hz-a'), ...filler(1)], body: [slot('a-red', 'RED')] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });
    arrange(g, c, { hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-red', 'RED')] });

    const bPending = syncOf(b, (s) => s.pendingReaction?.canReact === true);
    playCard(g, a, atk, hit(b, 'b-red'));
    await bPending;
    const redirect1 = syncOf(a, (s) => s.turnSubPhase === 'MUST_REDIRECT');
    react(g, b, true);
    await redirect1;

    const cPending = syncOf(c, (s) => s.pendingReaction?.canReact === true);
    playCard(g, a, atk, hit(c, 'c-red'));
    await cPending;
    const redirect2 = syncOf(a, (s) => s.pendingRedirect?.excludedPlayerIds.length === 2);
    react(g, c, true);
    expect((await redirect2).pendingRedirect?.excludedPlayerIds).toEqual([
      b.info.playerId,
      c.info.playerId,
    ]);

    const aDone = syncOf(a, (s) => s.turnState.currentPlayerId === b.info.playerId);
    playCard(g, a, atk, hit(a, 'a-red'));
    const doneDto = await aDone;
    expect(doneDto.pendingReaction).toBeUndefined();
    expect(doneDto.me.body[0]?.status).toBe('INFECTED');
    expect(ids(doneDto.me.hand)).toContain('hz-a');
  });

  it('MEDICINE de un portador de TRICK_OR_TREAT sobre B: el traje bloquea, A redirige a su órgano y conserva la carta', async () => {
    const g = await setupGame(2);
    const [a, b] = g.seats as [Seat, Seat];
    const md: Card = { ...mk('MEDICINE', 'RED', null, 'md'), variant: 'NORMAL' };
    arrange(g, a, { hand: [md, ...filler(2)], body: [slot('a-red', 'RED')] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });
    g.state().players.find((p) => p.playerId === a.info.playerId)!.trickOrTreatCard = treat(
      'TRICK_OR_TREAT',
      'tot',
    );

    const pending = syncOf(b, (d) => d.pendingReaction?.canReact === true);
    playCard(g, a, md, hit(b, 'b-red'));
    await pending;

    const redirect = syncOf(a, (d) => d.turnSubPhase === 'MUST_REDIRECT');
    react(g, b, true);
    const redirectDto = await redirect;
    expect(redirectDto.pendingRedirect?.excludedPlayerIds).toEqual([b.info.playerId]);
    expect(redirectDto.me.trickOrTreatCard?.id).toBe('tot');

    const aDone = syncOf(a, (d) => d.turnState.currentPlayerId === b.info.playerId);
    playCard(g, a, md, hit(a, 'a-red'));
    const doneDto = await aDone;
    expect(doneDto.pendingReaction).toBeUndefined();
    expect(doneDto.me.body[0]?.status).toBe('VACCINATED');
    expect(doneDto.me.trickOrTreatCard?.id).toBe('tot');
    const bState = g.state().players.find((p) => p.playerId === b.info.playerId)!;
    expect(bState.body[0]?.status).toBe('HEALTHY');
    expect(bState.trickOrTreatCard).toBeNull();
  });

  it('un defensor que se desconecta equivale a useHazmat: false', async () => {
    const g = await setupGame(3);
    const [a, b, c] = g.seats as [Seat, Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });
    arrange(g, c, { hand: filler(3) });

    const pending = syncOf(a, (d) => d.pendingReaction !== undefined);
    playCard(g, a, atk, hit(b, 'b-red'));
    await pending;

    const resolved = syncOf(
      a,
      (d) => d.pendingReaction === undefined && d.turnState.currentPlayerId === b.info.playerId,
    );
    b.client.disconnect();
    await resolved;
    expect(g.state().players.find((p) => p.playerId === b.info.playerId)!.body[0]?.status).toBe(
      'INFECTED',
    );
  });
});

// ---------------------------------------------------------------------------
// HAZMAT_SUIT contra LATEX_GLOVE
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT contra LATEX_GLOVE (sockets)', () => {
  it('quien usa el traje conserva sus otras 2 cartas; el rival sin traje queda con la mano vacía', async () => {
    const g = await setupGame(3);
    const [a, b, c] = g.seats as [Seat, Seat, Seat];
    const lg = treat('LATEX_GLOVE', 'lg');
    arrange(g, a, { hand: [lg, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), organ('RED', 'b2'), organ('GREEN', 'b3')] });
    arrange(g, c, { hand: filler(3) });

    const pendingB = syncOf(b, (d) => d.pendingReaction?.canReact === true);
    const pendingC = syncOf(c, (d) => d.pendingReaction !== undefined);
    playCard(g, a, lg);
    await pendingB;
    expect((await pendingC).pendingReaction?.canReact).toBe(false);

    const aDone = syncOf(
      a,
      (d) => d.pendingReaction === undefined && d.turnState.currentPlayerId === b.info.playerId,
    );
    const bDone = syncOf(b, (d) => d.turnState.isMyTurn);
    react(g, b, true);
    const aDto = await aDone;
    const bDto = await bDone;

    expect(ids(bDto.me.hand)).toEqual(['b2', 'b3']);
    expect(aDto.opponents.find((o) => o.playerId === b.info.playerId)?.handCount).toBe(2);
    expect(aDto.opponents.find((o) => o.playerId === c.info.playerId)?.handCount).toBe(0);
    expect(aDto.decks.discardPileCount).toBe(1 + 1 + 3); // guante + traje + mano de C
  });
});

// ---------------------------------------------------------------------------
// Expiración del temporizador de reacción
// ---------------------------------------------------------------------------

describe('Temporizador de reacción (sockets)', () => {
  it('si nadie responde dentro del plazo, el ataque se ejecuta automáticamente', async () => {
    const g = await setupGame(2, 250);
    const [a, b] = g.seats as [Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });

    const pending = syncOf(b, (d) => d.pendingReaction?.canReact === true);
    const startedAt = Date.now();
    playCard(g, a, atk, { targetPlayerId: b.info.playerId, targetSlotId: 'b-red' });
    const pendingDto = await pending;
    expect(pendingDto.pendingReaction!.expiresAt).toBeGreaterThan(startedAt);
    expect(g.state().pendingReaction).toBeDefined();

    const aDone = syncOf(a, (d) => d.pendingReaction === undefined && d.opponents[0]?.body[0]?.status === 'INFECTED');
    const bDone = syncOf(b, (d) => d.turnState.isMyTurn);
    const aDto = await aDone;
    const bDto = await bDone;

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(200);
    expect(aDto.turnState.currentPlayerId).toBe(b.info.playerId);
    expect(aDto.me.hand).toHaveLength(3);
    expect(ids(bDto.me.hand)).toContain('hz-b'); // no lo usó
    expect(bDto.me.body[0]?.status).toBe('INFECTED');
  });

  it('una reacción tardía tras la expiración se rechaza con NO_PENDING_REACTION', async () => {
    const g = await setupGame(2, 150);
    const [a, b] = g.seats as [Seat, Seat];
    const atk = virus('RED', 'atk');
    arrange(g, a, { hand: [atk, ...filler(2)] });
    arrange(g, b, { hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] });

    const resolved = syncOf(b, (d) => d.turnState.isMyTurn);
    playCard(g, a, atk, { targetPlayerId: b.info.playerId, targetSlotId: 'b-red' });
    await resolved;

    const late = errorOf(b, 'NO_PENDING_REACTION');
    react(g, b, true);
    await late;
  });
});

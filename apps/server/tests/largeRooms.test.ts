import { describe, expect, it } from 'vitest';
import type {
  Card,
  CardColor,
  ExpansionId,
  GameActionPayload,
  GameState,
  OrganSlot,
  PlayCardTarget,
  ServerPlayer,
  TreatmentType,
} from '@virus/shared';
import {
  DEFAULT_MAX_PLAYERS,
  DOUBLE_DECK_MIN_PLAYERS,
  HALLOWEEN_DECK_SIZE,
  MAX_PLAYERS,
  VIRUS_2_DECK_SIZE,
  VIRUS_2_HALLOWEEN_DECK_SIZE,
  DECK_SIZE,
  createDeck,
  roomCreatePayloadSchema,
} from '@virus/shared';
import { computeOrganStatus, processAction } from '../src/engine';
import type { EngineContext } from '../src/engine';
import { RoomManager } from '../src/rooms/roomManager';
import type { Room } from '../src/rooms/roomManager';
import { buildClientState } from '../src/rooms/sanitizer';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = 1_700_000_000_000;
const ctx: EngineContext = { rng: () => 0.5, now: () => NOW };

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok result, got ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

/** Sala con host + (n-1) invitados. `maxPlayers` omitido => default de la sala. */
function roomWith(
  manager: RoomManager,
  n: number,
  opts: { maxPlayers?: number; expansions?: ExpansionId[] } = {},
) {
  const created = ok(
    manager.createRoom('Host', 'sock-0', 45, opts.expansions ?? [], opts.maxPlayers),
  );
  const players = [created.player];
  for (let i = 1; i < n; i++) {
    players.push(ok(manager.joinRoom(created.room.roomId, `P${i}`, `sock-${i}`)).player);
  }
  return { room: created.room as Room, players };
}

// ---------------------------------------------------------------------------
// 1. Cupo de la sala (maxPlayers)
// ---------------------------------------------------------------------------

describe('Salas grandes - constantes y esquema', () => {
  it('conserva el default en 6, tope en 12 y umbral de mazo doble en 7', () => {
    expect(DEFAULT_MAX_PLAYERS).toBe(6);
    expect(MAX_PLAYERS).toBe(12);
    expect(DOUBLE_DECK_MIN_PLAYERS).toBe(7);
  });

  it('roomCreatePayloadSchema: maxPlayers default 6 y rango 2..12', () => {
    expect(roomCreatePayloadSchema.parse({ nickname: 'Ana' }).maxPlayers).toBe(6);
    expect(roomCreatePayloadSchema.parse({ nickname: 'Ana', maxPlayers: 12 }).maxPlayers).toBe(12);
    expect(roomCreatePayloadSchema.safeParse({ nickname: 'Ana', maxPlayers: 13 }).success).toBe(false);
    expect(roomCreatePayloadSchema.safeParse({ nickname: 'Ana', maxPlayers: 1 }).success).toBe(false);
  });
});

describe('Salas grandes - cupo en room:join', () => {
  it('sala por defecto: límite efectivo de 6 jugadores; el 7.º es rechazado', () => {
    const manager = new RoomManager();
    const { room } = roomWith(manager, 6);
    expect(room.state.config.maxPlayers).toBe(6);
    expect(room.state.config.deckMultiplier).toBe(1);
    expect(room.state.players).toHaveLength(6);
    expect(manager.joinRoom(room.roomId, 'Seventh', 'sock-7')).toMatchObject({
      ok: false,
      error: { code: 'ROOM_FULL' },
    });
    expect(manager.toRoomUpdated(room).config.maxPlayers).toBe(6);
  });

  it('sala con maxPlayers 12: acepta 12 jugadores y rechaza el 13.º', () => {
    const manager = new RoomManager();
    const { room } = roomWith(manager, 12, { maxPlayers: 12 });
    expect(room.state.config.maxPlayers).toBe(12);
    expect(room.state.players).toHaveLength(12);
    expect(manager.joinRoom(room.roomId, 'Thirteenth', 'sock-13')).toMatchObject({
      ok: false,
      error: { code: 'ROOM_FULL' },
    });
    expect(manager.toRoomUpdated(room).config.maxPlayers).toBe(12);
  });

  it('un cupo personalizado menor (maxPlayers 3) se respeta', () => {
    const manager = new RoomManager();
    const { room } = roomWith(manager, 3, { maxPlayers: 3 });
    expect(manager.joinRoom(room.roomId, 'Fourth', 'sock-4')).toMatchObject({
      ok: false,
      error: { code: 'ROOM_FULL' },
    });
  });
});

// ---------------------------------------------------------------------------
// 2. createDeck con deckMultiplier = 2
// ---------------------------------------------------------------------------

describe('createDeck con deckMultiplier', () => {
  const cases: Array<[string, ExpansionId[], number, number]> = [
    ['base', [], DECK_SIZE, 136],
    ['HALLOWEEN', ['HALLOWEEN'], HALLOWEEN_DECK_SIZE, 160],
    ['VIRUS_2', ['VIRUS_2'], VIRUS_2_DECK_SIZE, 202],
    ['VIRUS_2 + HALLOWEEN', ['VIRUS_2', 'HALLOWEEN'], VIRUS_2_HALLOWEEN_DECK_SIZE, 226],
  ];

  it.each(cases)('%s: multiplier 2 => %i x 2 cartas con ids únicos', (_n, exps, single, double) => {
    const one = createDeck(exps, 1);
    const two = createDeck(exps, 2);
    expect(one).toHaveLength(single);
    expect(two).toHaveLength(double);
    expect(two).toHaveLength(single * 2);
    expect(new Set(two.map((c) => c.id)).size).toBe(double);

    // La primera copia es idéntica al mazo simple (mismos ids y cartas).
    expect(two.slice(0, single)).toEqual(one);
    // La segunda copia es exacta salvo el sufijo `-d2`.
    expect(two.slice(single)).toEqual(one.map((c) => ({ ...c, id: `${c.id}-d2` })));
  });

  it('multiplier 1 (o por defecto) devuelve exactamente el mazo actual', () => {
    expect(createDeck()).toEqual(createDeck([], 1));
    expect(createDeck(['HALLOWEEN'])).toEqual(createDeck(['HALLOWEEN'], 1));
  });

  it('las copias de Halloween conservan el prefijo hw- con sufijo -d2', () => {
    const deck = createDeck(['HALLOWEEN'], 2);
    const hw = deck.filter((c) => c.id.startsWith('hw-'));
    expect(hw).toHaveLength(24);
    const copies = hw.filter((c) => c.id.endsWith('-d2'));
    expect(copies).toHaveLength(12);
    expect(copies.filter((c) => c.treatmentType === 'TRICK_OR_TREAT')).toHaveLength(1);
    expect(deck.filter((c) => c.treatmentType === 'TRICK_OR_TREAT')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 3. Activación dinámica del mazo doble
// ---------------------------------------------------------------------------

describe('Activación dinámica de deckMultiplier', () => {
  it('maxPlayers 10 iniciando con 6 jugadores => deckMultiplier 1 (68 cartas)', () => {
    const manager = new RoomManager();
    const { room, players } = roomWith(manager, 6, { maxPlayers: 10 });
    ok(manager.startGame(room.roomId, players[0]!.playerId));
    expect(room.state.config.deckMultiplier).toBe(1);
    expect(room.state.config.maxPlayers).toBe(10);
    // 68 cartas - 18 repartidas.
    expect(room.state.decks.drawPile).toHaveLength(DECK_SIZE - 6 * 3);
  });

  it.each([7, 12])('iniciando con %i jugadores => deckMultiplier 2 (mazo doble)', (n) => {
    const manager = new RoomManager();
    const { room, players } = roomWith(manager, n, { maxPlayers: 12 });
    ok(manager.startGame(room.roomId, players[0]!.playerId));
    expect(room.state.config.deckMultiplier).toBe(2);
    expect(room.state.config.maxPlayers).toBe(12);
    const total =
      room.state.decks.drawPile.length +
      room.state.players.reduce((acc, p) => acc + p.hand.length, 0);
    expect(total).toBe(DECK_SIZE * 2);
    const ids = [
      ...room.state.decks.drawPile,
      ...room.state.players.flatMap((p) => p.hand),
    ].map((c) => c.id);
    expect(new Set(ids).size).toBe(DECK_SIZE * 2);
  });

  it('el DTO sanitizado y room:updated exponen maxPlayers y deckMultiplier', () => {
    const manager = new RoomManager();
    const { room, players } = roomWith(manager, 8, { maxPlayers: 12 });
    expect(manager.toRoomUpdated(room).config.maxPlayers).toBe(12);
    ok(manager.startGame(room.roomId, players[0]!.playerId));
    const dto = buildClientState(room.state, players[0]!.playerId, NOW);
    expect(dto.config.maxPlayers).toBe(12);
    expect(dto.config.deckMultiplier).toBe(2);
  });

  it('en la revancha se recalcula: 7 conectados => 2; si solo quedan 6 => vuelve a 1', () => {
    const manager = new RoomManager();
    const { room, players } = roomWith(manager, 7, {
      maxPlayers: 10,
      expansions: ['HALLOWEEN'],
    });
    const hostId = players[0]!.playerId;
    ok(manager.startGame(room.roomId, hostId));
    expect(room.state.config.deckMultiplier).toBe(2);

    // Revancha con los 7 conectados: sigue con mazo doble.
    room.state.status = 'FINISHED';
    ok(manager.startRematch(room.roomId, hostId));
    expect(room.state.config.deckMultiplier).toBe(2);
    const doubleTotal =
      room.state.decks.drawPile.length + room.state.players.reduce((a, p) => a + p.hand.length, 0);
    expect(doubleTotal).toBe(HALLOWEEN_DECK_SIZE * 2);

    // Uno se desconecta: solo quedan 6 => mazo simple.
    room.state.status = 'FINISHED';
    room.state.players[6]!.isConnected = false;
    ok(manager.startRematch(room.roomId, hostId));
    expect(room.state.players).toHaveLength(6);
    expect(room.state.config.deckMultiplier).toBe(1);
    expect(room.state.config.maxPlayers).toBe(10);
    const singleTotal =
      room.state.decks.drawPile.length + room.state.players.reduce((a, p) => a + p.hand.length, 0);
    expect(singleTotal).toBe(HALLOWEEN_DECK_SIZE);
  });
});

// ---------------------------------------------------------------------------
// 4. Doble TRICK_OR_TREAT y BODY_SWAP con 8 jugadores
// ---------------------------------------------------------------------------

let uid = 0;
const mk = (
  type: Card['type'],
  color: CardColor,
  treatmentType: TreatmentType | null = null,
  id?: string,
): Card => ({
  id: id ?? `c${++uid}`,
  type,
  color,
  variant: 'NORMAL',
  treatmentType,
  name: `${type}-${color}`,
});
const med = (color: CardColor, id: string) => mk('MEDICINE', color, null, id);
const virus = (color: CardColor, id: string) => mk('VIRUS', color, null, id);
const treat = (t: TreatmentType, id: string) => mk('TREATMENT', 'NONE', t, id);
const filler = (n: number): Card[] =>
  Array.from({ length: n }, () => mk('VIRUS', 'RED', null, `filler-${++uid}`));
const slot = (slotId: string, color: CardColor, modifiers: Card[] = []): OrganSlot => ({
  slotId,
  organCard: mk('ORGAN', color, null, `organ-${slotId}`),
  modifiers,
  status: computeOrganStatus(modifiers),
});

interface PlayerSpec {
  id: string;
  hand?: Card[];
  body?: OrganSlot[];
  trickOrTreatCard?: Card | null;
}

function mkState(specs: PlayerSpec[]): GameState {
  const players: ServerPlayer[] = specs.map((s, i) => ({
    playerId: s.id,
    sessionToken: `token-${s.id}`,
    socketId: null,
    nickname: s.id,
    isHost: i === 0,
    isConnected: true,
    hand: s.hand ?? filler(3),
    body: s.body ?? [],
    trickOrTreatCard: s.trickOrTreatCard ?? null,
  }));
  return {
    roomId: 'ROOM01',
    status: 'IN_PROGRESS',
    lastActivityTimestamp: 0,
    config: {
      minPlayers: 2,
      maxPlayers: 12,
      deckMultiplier: 2,
      organsToWin: 4,
      turnTimeoutSeconds: 45,
      expansions: ['HALLOWEEN'],
    },
    turnState: {
      currentPlayerId: specs[0]!.id,
      turnOrder: specs.map((s) => s.id),
      direction: 1,
      turnNumber: 1,
      turnStartedAt: NOW,
    },
    decks: { drawPile: filler(60), discardPile: [], quarantinePile: [] },
    players,
    winnerId: null,
    lastActionLog: null,
  };
}

const player = (s: GameState, id: string) => s.players.find((p) => p.playerId === id)!;
const slotOf = (s: GameState, pid: string, slotId: string) =>
  player(s, pid).body.find((x) => x.slotId === slotId);

function play(state: GameState, playerId: string, card: Card, target: PlayCardTarget = null) {
  const action = {
    roomId: state.roomId,
    playerId,
    actionType: 'PLAY_CARD',
    payload: { cardId: card.id, target },
  } as GameActionPayload;
  const result = processAction(state, action, ctx);
  if (!result.ok) throw new Error(`acción rechazada: ${result.error.code}`);
  return result.state;
}
const onSlot = (targetPlayerId: string, targetSlotId: string): PlayCardTarget => ({
  targetPlayerId,
  targetSlotId,
});

describe('Doble TRICK_OR_TREAT simultáneo (mazo doble + HALLOWEEN)', () => {
  const ttA = () => treat('TRICK_OR_TREAT', 'tt-a');
  const ttB = () => treat('TRICK_OR_TREAT', 'tt-b-d2');

  it('MEDICINE: curar a un rival que ya porta trickOrTreatCard => ambos conservan la suya', () => {
    const m = med('GREEN', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', body: [slot('b-green', 'GREEN', [virus('GREEN', 'vg')])], trickOrTreatCard: ttB() },
      { id: 'C' },
    ]);
    const next = play(s, 'A', m, onSlot('B', 'b-green'));
    expect(slotOf(next, 'B', 'b-green')?.status).toBe('HEALTHY');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });

  it('MEDICINE: vacunar a un rival que ya porta trickOrTreatCard aplica la vacuna sin perder cartas', () => {
    const m = med('RED', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', body: [slot('b-red', 'RED')], trickOrTreatCard: ttB() },
    ]);
    const next = play(s, 'A', m, onSlot('B', 'b-red'));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('VACCINATED');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });

  it('MEDICINE: inmunizar a un rival que ya porta trickOrTreatCard no pierde ninguna carta', () => {
    const m = med('RED', 'm2');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', body: [slot('b-red', 'RED', [med('RED', 'm1')])], trickOrTreatCard: ttB() },
    ]);
    const next = play(s, 'A', m, onSlot('B', 'b-red'));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('IMMUNIZED');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });

  it('curar a un tercer jugador libre sí transfiere la carta', () => {
    const m = med('GREEN', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', trickOrTreatCard: ttB() },
      { id: 'C', body: [slot('c-green', 'GREEN', [virus('GREEN', 'vg')])] },
    ]);
    const next = play(s, 'A', m, onSlot('C', 'c-green'));
    expect(slotOf(next, 'C', 'c-green')?.status).toBe('HEALTHY');
    expect(player(next, 'C').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });

  it('FAILED_EXPERIMENT (modo MEDICINE) no sobrescribe el trickOrTreatCard del rival', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', body: [slot('b-red', 'RED', [virus('RED', 'vr')])], trickOrTreatCard: ttB() },
    ]);
    const next = play(s, 'A', fe, { targetPlayerId: 'B', targetSlotId: 'b-red', experimentMode: 'MEDICINE' });
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });

  it('QUARANTINE sobre un rival que ya porta trickOrTreatCard no sobrescribe ni pierde cartas', () => {
    const q = treat('QUARANTINE', 'q');
    const s = mkState([
      { id: 'A', hand: [q, ...filler(2)], trickOrTreatCard: ttA() },
      { id: 'B', body: [slot('b-red', 'RED', [virus('RED', 'vr')])], trickOrTreatCard: ttB() },
    ]);
    const next = play(s, 'A', q, onSlot('B', 'b-red'));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(next.decks.quarantinePile.map((c) => c.id)).toEqual(['vr']);
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt-a');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt-b-d2');
  });
});

describe('BODY_SWAP con 8 jugadores y dos trickOrTreatCard activos', () => {
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
  const build = () => {
    const bs = treat('BODY_SWAP', 'bs');
    const specs: PlayerSpec[] = ids.map((id, i) => ({
      id,
      hand: i === 0 ? [bs, ...filler(2)] : filler(3),
      body: [slot(`${id}-slot`, 'RED')],
      trickOrTreatCard:
        id === 'P2' ? treat('TRICK_OR_TREAT', 'tt-1') : id === 'P5' ? treat('TRICK_OR_TREAT', 'tt-2-d2') : null,
    }));
    return { s: mkState(specs), bs };
  };

  it('CLOCKWISE: cuerpos y ambos trickOrTreatCard avanzan una posición', () => {
    const { s, bs } = build();
    const next = play(s, 'P1', bs, { direction: 'CLOCKWISE' });
    ids.forEach((id, i) => {
      const prev = ids[(i - 1 + ids.length) % ids.length]!;
      expect(player(next, id).body.map((x) => x.slotId)).toEqual([`${prev}-slot`]);
    });
    expect(player(next, 'P3').trickOrTreatCard?.id).toBe('tt-1');
    expect(player(next, 'P6').trickOrTreatCard?.id).toBe('tt-2-d2');
    for (const id of ['P1', 'P2', 'P4', 'P5', 'P7', 'P8']) {
      expect(player(next, id).trickOrTreatCard).toBeNull();
    }
    expect(next.players.filter((p) => p.trickOrTreatCard).length).toBe(2);
  });

  it('COUNTER_CLOCKWISE: ambas cartas retroceden una posición', () => {
    const { s, bs } = build();
    const next = play(s, 'P1', bs, { direction: 'COUNTER_CLOCKWISE' });
    expect(player(next, 'P1').trickOrTreatCard?.id).toBe('tt-1');
    expect(player(next, 'P4').trickOrTreatCard?.id).toBe('tt-2-d2');
    expect(player(next, 'P2').trickOrTreatCard).toBeNull();
    expect(player(next, 'P5').trickOrTreatCard).toBeNull();
    expect(next.players.filter((p) => p.trickOrTreatCard).length).toBe(2);
  });
});

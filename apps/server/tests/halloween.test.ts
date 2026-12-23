import { describe, expect, it } from 'vitest';
import type {
  Card,
  CardColor,
  CardVariant,
  ExperimentMode,
  GameActionPayload,
  GameState,
  OrganSlot,
  PlayCardTarget,
  ServerPlayer,
  SwapDirection,
  TreatmentType,
} from '@virus/shared';
import {
  HALLOWEEN_DECK_SIZE,
  HALLOWEEN_EXPANSION_SIZE,
  VIRUS_2_DECK_SIZE,
  VIRUS_2_HALLOWEEN_DECK_SIZE,
  gameActionPayloadSchema,
} from '@virus/shared';
import {
  autoPass,
  computeOrganStatus,
  createDeck,
  createInitialGameState,
  enumerateRedirectTargets,
  processAction,
  processReaction,
} from '../src/engine';
import type { EngineContext } from '../src/engine';
import { buildClientState } from '../src/rooms/sanitizer';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = 1_700_000_000_000;
const ctx: EngineContext = { rng: () => 0.5, now: () => NOW };

let uid = 0;
const mk = (
  type: Card['type'],
  color: CardColor,
  variant: CardVariant = 'NORMAL',
  treatmentType: TreatmentType | null = null,
  id?: string,
): Card => ({
  id: id ?? `h${++uid}`,
  type,
  color,
  variant,
  treatmentType,
  name: `${variant}-${type}-${color}`,
});
const organ = (color: CardColor, id?: string) => mk('ORGAN', color, 'NORMAL', null, id);
const mutant = (id?: string) => mk('ORGAN', 'ORANGE', 'MUTANT', null, id);
const virus = (color: CardColor, id?: string) => mk('VIRUS', color, 'NORMAL', null, id);
const evolved = (color: CardColor, id?: string) => mk('VIRUS', color, 'EVOLVED', null, id);
const med = (color: CardColor, id?: string) => mk('MEDICINE', color, 'NORMAL', null, id);
const treat = (t: TreatmentType, id?: string) => mk('TREATMENT', 'NONE', 'NORMAL', t, id);
const thief = (color: CardColor, id?: string) => mk('TREATMENT', color, 'NORMAL', 'COLOR_THIEF', id);
const hazmat = (id?: string) => treat('HAZMAT_SUIT', id);
const filler = (n: number): Card[] =>
  Array.from({ length: n }, () => mk('VIRUS', 'RED', 'NORMAL', null, `filler-${++uid}`));

const slot = (slotId: string, color: CardColor, modifiers: Card[] = []): OrganSlot => ({
  slotId,
  organCard: organ(color, `organ-${slotId}`),
  modifiers,
  status: computeOrganStatus(modifiers),
});
const healthy = (slotId: string, color: CardColor) => slot(slotId, color);
const immunized = (slotId: string, color: CardColor) =>
  slot(slotId, color, [med(color, `m1-${slotId}`), med(color, `m2-${slotId}`)]);

interface PlayerSpec {
  id: string;
  hand?: Card[];
  body?: OrganSlot[];
  trickOrTreatCard?: Card | null;
  isConnected?: boolean;
}

function mkState(specs: PlayerSpec[]): GameState {
  const players: ServerPlayer[] = specs.map((s, i) => ({
    playerId: s.id,
    sessionToken: `token-${s.id}`,
    socketId: null,
    nickname: s.id,
    isHost: i === 0,
    isConnected: s.isConnected ?? true,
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
      maxPlayers: 6,
      deckMultiplier: 1,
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
    decks: { drawPile: filler(40), discardPile: [], quarantinePile: [] },
    players,
    winnerId: null,
    lastActionLog: null,
  };
}

const player = (s: GameState, id: string) => s.players.find((p) => p.playerId === id)!;
const slotOf = (s: GameState, pid: string, slotId: string) =>
  player(s, pid).body.find((x) => x.slotId === slotId);
const bodyIds = (s: GameState, id: string) => player(s, id).body.map((x) => x.slotId);
const handIds = (s: GameState, id: string) => player(s, id).hand.map((c) => c.id);
const discardIds = (s: GameState) => s.decks.discardPile.map((c) => c.id);

function act(state: GameState, action: Omit<GameActionPayload, 'roomId'>) {
  return processAction(state, { roomId: state.roomId, ...action } as GameActionPayload, ctx);
}
const play = (state: GameState, playerId: string, card: Card, target: PlayCardTarget = null) =>
  act(state, { playerId, actionType: 'PLAY_CARD', payload: { cardId: card.id, target } });
const endTurn = (state: GameState, playerId: string) =>
  act(state, { playerId, actionType: 'END_TURN' });
const discard = (state: GameState, playerId: string, ...cardIds: string[]) =>
  act(state, { playerId, actionType: 'DISCARD', payload: { cardIds } });

function ok(result: { ok: boolean }): GameState {
  const r = result as { ok: true; state: GameState } | { ok: false; error: { code: string } };
  if (!r.ok) throw new Error(`Se esperaba éxito, error: ${r.error.code}`);
  return r.state;
}
function errorCode(result: { ok: boolean }): string {
  const r = result as { ok: true } | { ok: false; error: { code: string } };
  if (r.ok) throw new Error('Se esperaba un error');
  return r.error.code;
}
const react = (state: GameState, playerId: string, useHazmat: boolean, cardId?: string) =>
  processReaction(state, playerId, { useHazmat, ...(cardId ? { cardId } : {}) }, ctx);

const onSlot = (targetPlayerId: string, targetSlotId: string): PlayCardTarget => ({
  targetPlayerId,
  targetSlotId,
});
const experiment = (
  targetPlayerId: string,
  targetSlotId: string,
  experimentMode: ExperimentMode,
): PlayCardTarget => ({ targetPlayerId, targetSlotId, experimentMode });
const swap = (direction: SwapDirection): PlayCardTarget => ({ direction });
const alien = (
  sourcePlayerId: string,
  sourceSlotId: string,
  targetPlayerId: string,
  targetSlotId: string,
): PlayCardTarget => ({ sourcePlayerId, sourceSlotId, targetPlayerId, targetSlotId });

// ---------------------------------------------------------------------------
// 1. Mazo
// ---------------------------------------------------------------------------

describe('createDeck con HALLOWEEN', () => {
  const count = (deck: Card[], pred: (c: Card) => boolean) => deck.filter(pred).length;

  it('base + HALLOWEEN = 80 cartas y base + VIRUS_2 + HALLOWEEN = 113', () => {
    expect(HALLOWEEN_EXPANSION_SIZE).toBe(12);
    expect(createDeck(['HALLOWEEN'])).toHaveLength(80);
    expect(createDeck(['HALLOWEEN'])).toHaveLength(HALLOWEEN_DECK_SIZE);
    expect(createDeck(['VIRUS_2', 'HALLOWEEN'])).toHaveLength(113);
    expect(createDeck(['HALLOWEEN', 'VIRUS_2'])).toHaveLength(VIRUS_2_HALLOWEEN_DECK_SIZE);
    // Sin HALLOWEEN el mazo no cambia.
    expect(createDeck()).toHaveLength(68);
    expect(createDeck(['VIRUS_2'])).toHaveLength(VIRUS_2_DECK_SIZE);
    expect(VIRUS_2_DECK_SIZE).toBe(101);
  });

  it('los ids son únicos en todas las combinaciones', () => {
    for (const exp of [['HALLOWEEN'], ['VIRUS_2', 'HALLOWEEN']] as const) {
      const deck = createDeck([...exp]);
      expect(new Set(deck.map((c) => c.id)).size).toBe(deck.length);
    }
  });

  it('aporta exactamente la composición de la Sección 8.3', () => {
    const base = new Set(createDeck().map((c) => c.id));
    const extra = createDeck(['HALLOWEEN']).filter((c) => !base.has(c.id));
    expect(extra).toHaveLength(12);

    const mutants = extra.filter((c) => c.type === 'ORGAN');
    expect(mutants).toHaveLength(1);
    expect(mutants[0]).toMatchObject({ color: 'ORANGE', variant: 'MUTANT', treatmentType: null });

    const byType = (t: TreatmentType) => count(extra, (c) => c.treatmentType === t);
    expect(byType('TRICK_OR_TREAT')).toBe(1);
    expect(byType('ALIEN_TRANSPLANT')).toBe(2);
    expect(byType('FAILED_EXPERIMENT')).toBe(2);
    expect(byType('BODY_SWAP')).toBe(1);
    expect(byType('APPARITION')).toBe(1);
    expect(byType('COLOR_THIEF')).toBe(4);

    const thieves = extra.filter((c) => c.treatmentType === 'COLOR_THIEF');
    expect(thieves.map((c) => c.color).sort()).toEqual(['BLUE', 'GREEN', 'RED', 'YELLOW']);
    expect(count(extra, (c) => c.type === 'TREATMENT')).toBe(11);
    expect(count(extra, (c) => c.type === 'VIRUS' || c.type === 'MEDICINE')).toBe(0);
  });

  it('la expansión VIRUS_2 conserva sus 33 cartas junto a HALLOWEEN', () => {
    const v2 = createDeck(['VIRUS_2']);
    const both = createDeck(['VIRUS_2', 'HALLOWEEN']);
    const v2Ids = new Set(v2.map((c) => c.id));
    expect(both.filter((c) => !v2Ids.has(c.id))).toHaveLength(12);
    expect(both.some((c) => c.color === 'BIONIC')).toBe(true);
    expect(both.some((c) => c.variant === 'MUTANT')).toBe(true);
  });

  it('createInitialGameState reparte con HALLOWEEN, inicializa trickOrTreatCard: null y conserva el mazo', () => {
    const state = createInitialGameState(
      'ABCDEF',
      [
        { playerId: 'A', sessionToken: 'ta', socketId: null, nickname: 'A', isHost: true },
        { playerId: 'B', sessionToken: 'tb', socketId: null, nickname: 'B', isHost: false },
      ],
      ctx,
      { expansions: ['HALLOWEEN'] },
    );
    expect(state.players.every((p) => p.trickOrTreatCard === null)).toBe(true);
    expect(state.decks.drawPile.length + state.players.reduce((n, p) => n + p.hand.length, 0)).toBe(80);
    expect(state.config.expansions).toEqual(['HALLOWEEN']);
  });
});

describe('esquemas Zod de game:action (HALLOWEEN)', () => {
  const base = { roomId: 'ABCDEF', playerId: 'p1', actionType: 'PLAY_CARD' as const };
  const parse = (target: unknown) =>
    gameActionPayloadSchema.safeParse({ ...base, payload: { cardId: 'c1', target } }).success;

  it('acepta direction, experimentMode y el objetivo de ALIEN_TRANSPLANT', () => {
    expect(parse({ direction: 'CLOCKWISE' })).toBe(true);
    expect(parse({ direction: 'COUNTER_CLOCKWISE' })).toBe(true);
    expect(parse({ targetPlayerId: 'B', targetSlotId: 's1', experimentMode: 'VIRUS' })).toBe(true);
    expect(parse({ targetPlayerId: 'B', targetSlotId: 's1', experimentMode: 'MEDICINE' })).toBe(true);
    expect(parse({ targetPlayerId: 'B', targetSlotId: 's1' })).toBe(true);
    expect(
      parse({ sourcePlayerId: 'A', sourceSlotId: 's1', targetPlayerId: 'B', targetSlotId: 's2' }),
    ).toBe(true);
  });

  it('rechaza valores fuera de los enums y claves desconocidas', () => {
    expect(parse({ direction: 'UP' })).toBe(false);
    expect(parse({ targetPlayerId: 'B', targetSlotId: 's1', experimentMode: 'BOTH' })).toBe(false);
    expect(parse({ direction: 'CLOCKWISE', extra: 1 })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. MUTANT
// ---------------------------------------------------------------------------

describe('Órgano Mutante (MUTANT)', () => {
  it('reemplaza un órgano propio con sus modificadores y entra HEALTHY como ORANGE', () => {
    const mu = mutant('mu');
    const s = mkState([
      {
        id: 'A',
        hand: [mu, ...filler(2)],
        body: [slot('a-red', 'RED', [virus('RED', 'v1')]), healthy('a-green', 'GREEN')],
      },
      { id: 'B' },
    ]);
    const next = ok(play(s, 'A', mu, onSlot('A', 'a-red')));

    // Conserva la posición y deja el estado limpio.
    expect(bodyIds(next, 'A')).toEqual(['slot-mu', 'a-green']);
    const created = slotOf(next, 'A', 'slot-mu')!;
    expect(created.status).toBe('HEALTHY');
    expect(created.modifiers).toEqual([]);
    expect(created.organCard.color).toBe('ORANGE');
    // Órgano reemplazado y sus modificadores van al descarte (conservación de cartas).
    expect(discardIds(next).sort()).toEqual(['organ-a-red', 'v1']);
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('puede reemplazar un órgano IMMUNIZED y devuelve sus 2 medicinas al descarte', () => {
    const mu = mutant('mu');
    const s = mkState([
      { id: 'A', hand: [mu, ...filler(2)], body: [immunized('a-blue', 'BLUE')] },
      { id: 'B' },
    ]);
    const next = ok(play(s, 'A', mu, onSlot('A', 'a-blue')));
    expect(discardIds(next).sort()).toEqual(['m1-a-blue', 'm2-a-blue', 'organ-a-blue']);
    expect(slotOf(next, 'A', 'slot-mu')?.status).toBe('HEALTHY');
  });

  it('exige un órgano propio existente y un solo Mutante por cuerpo', () => {
    const mu = mutant('mu');
    const s = mkState([
      { id: 'A', hand: [mu, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', body: [healthy('b-red', 'RED')] },
    ]);
    expect(errorCode(play(s, 'A', mu, null))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', mu, onSlot('B', 'b-red')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', mu, onSlot('A', 'nope')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', mu, { targetPlayerId: 'A' }))).toBe('INVALID_TARGET');

    const empty = mkState([{ id: 'A', hand: [mu, ...filler(2)] }, { id: 'B' }]);
    expect(errorCode(play(empty, 'A', mu, null))).toBe('INVALID_TARGET');

    const already = mkState([
      {
        id: 'A',
        hand: [mu, ...filler(2)],
        body: [healthy('a-red', 'RED'), { ...healthy('x', 'ORANGE') }],
      },
      { id: 'B' },
    ]);
    expect(errorCode(play(already, 'A', mu, onSlot('A', 'a-red')))).toBe('DUPLICATE_ORGAN_COLOR');
  });

  it('no admite virus ni medicinas de colores básicos, pero sí MULTICOLOR', () => {
    const mutSlot: OrganSlot = {
      slotId: 'mu-slot',
      organCard: mutant('mu-organ'),
      modifiers: [],
      status: 'HEALTHY',
    };
    const vRed = virus('RED', 'v-red');
    const vMulti = virus('MULTICOLOR', 'v-multi');
    const mMulti = med('MULTICOLOR', 'm-multi');
    const mRed = med('RED', 'm-red');
    const s = mkState([
      { id: 'A', hand: [vRed, vMulti, mMulti], body: [], },
      { id: 'B', hand: [mRed, ...filler(2)], body: [mutSlot] },
    ]);
    expect(errorCode(play(s, 'A', vRed, onSlot('B', 'mu-slot')))).toBe('INCOMPATIBLE_COLOR');

    const infected = ok(play(s, 'A', vMulti, onSlot('B', 'mu-slot')));
    expect(slotOf(infected, 'B', 'mu-slot')?.status).toBe('INFECTED');

    // Virus multicolor apilado: cualquier medicina lo cura (SPEC §4.1.3).
    const healed = ok(play(infected, 'B', mRed, onSlot('B', 'mu-slot')));
    expect(slotOf(healed, 'B', 'mu-slot')?.status).toBe('HEALTHY');

    // Medicina básica sobre Mutante sano: incompatible. MULTICOLOR: vacuna.
    const solo = mkState([
      { id: 'A', hand: [mRed, mMulti, ...filler(1)], body: [mutSlot] },
      { id: 'B' },
    ]);
    expect(errorCode(play(solo, 'A', mRed, onSlot('A', 'mu-slot')))).toBe('INCOMPATIBLE_COLOR');
    const vaccinated = ok(play(solo, 'A', mMulti, onSlot('A', 'mu-slot')));
    expect(slotOf(vaccinated, 'A', 'mu-slot')?.status).toBe('VACCINATED');
  });

  it('cuenta como color independiente para ganar con 4 órganos sanos', () => {
    const mu = mutant('mu');
    const s = mkState([
      {
        id: 'A',
        hand: [mu, ...filler(2)],
        body: [
          healthy('a-red', 'RED'),
          healthy('a-green', 'GREEN'),
          healthy('a-blue', 'BLUE'),
          slot('a-yellow', 'YELLOW', [virus('YELLOW', 'vy')]),
        ],
      },
      { id: 'B' },
    ]);
    // Reemplazar el órgano infectado por el Mutante sano da la victoria inmediata.
    const next = ok(play(s, 'A', mu, onSlot('A', 'a-yellow')));
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// 3. TRICK_OR_TREAT
// ---------------------------------------------------------------------------

describe('TRICK_OR_TREAT (Truco o Trato)', () => {
  const fourHealthy = () => [
    healthy('b-red', 'RED'),
    healthy('b-green', 'GREEN'),
    healthy('b-blue', 'BLUE'),
    healthy('b-yellow', 'YELLOW'),
  ];

  it('se coloca sobre el cuerpo del rival (no va al descarte ni a la mano)', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([{ id: 'A', hand: [tt, ...filler(2)] }, { id: 'B' }]);
    const next = ok(play(s, 'A', tt, { targetPlayerId: 'B' }));
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(discardIds(next)).not.toContain('tt');
    expect(handIds(next, 'A')).not.toContain('tt');
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('rechaza objetivo propio, inexistente, sin objetivo y rival que ya la tiene', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([
      { id: 'A', hand: [tt, ...filler(2)] },
      { id: 'B', trickOrTreatCard: treat('TRICK_OR_TREAT', 'other') },
    ]);
    expect(errorCode(play(s, 'A', tt, { targetPlayerId: 'A' }))).toBe('SAME_PLAYER');
    expect(errorCode(play(s, 'A', tt, { targetPlayerId: 'Z' }))).toBe('PLAYER_NOT_FOUND');
    expect(errorCode(play(s, 'A', tt, null))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', tt, { targetPlayerId: 'B' }))).toBe('TRICK_OR_TREAT_ALREADY_PLACED');
  });

  it('bloquea la victoria de su portador aunque tenga 4 órganos sanos', () => {
    const s = mkState([
      { id: 'A' },
      { id: 'B', body: fourHealthy(), trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
    ]);
    const next = ok(discard(s, 'A', handIds(s, 'A')[0]!));
    expect(next.status).toBe('IN_PROGRESS');
    expect(next.winnerId).toBeNull();
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('el portador no bloquea la victoria de otros jugadores', () => {
    const s = mkState([
      { id: 'A', trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'B', body: fourHealthy() },
    ]);
    const next = ok(discard(s, 'A', handIds(s, 'A')[0]!));
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('B');
  });

  it('el portador solo puede medicar órganos ajenos mientras tenga la carta', () => {
    const m = med('RED', 'm');
    const without = mkState([
      { id: 'A', hand: [m, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', body: [healthy('b-red', 'RED')] },
    ]);
    expect(errorCode(play(without, 'A', m, onSlot('B', 'b-red')))).toBe('INVALID_TARGET');

    const withCard = mkState([
      {
        id: 'A',
        hand: [m, ...filler(2)],
        body: [healthy('a-red', 'RED')],
        trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt'),
      },
      { id: 'B', body: [healthy('b-red', 'RED')] },
    ]);
    const next = ok(play(withCard, 'A', m, onSlot('B', 'b-red')));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('VACCINATED');
  });

  it('al vacunar un órgano ajeno transfiere la carta y el emisor puede ganar de inmediato', () => {
    const m = med('RED', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], body: fourHealthy(), trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'B', body: [healthy('b2-red', 'RED')] },
    ]);
    // A (portador) no puede ganar con su 4 órganos; al medicar a B se libera y gana.
    const next = ok(play(s, 'A', m, onSlot('B', 'b2-red')));
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('A');
  });

  it('al curar un virus ajeno con una medicina transfiere la carta', () => {
    const m = med('GREEN', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'B', body: [slot('b-green', 'GREEN', [virus('GREEN', 'vg')])] },
    ]);
    const next = ok(play(s, 'A', m, onSlot('B', 'b-green')));
    expect(slotOf(next, 'B', 'b-green')?.status).toBe('HEALTHY');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
  });

  it('al inmunizar un órgano ajeno transfiere la carta', () => {
    const m = med('BLUE', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'B', body: [slot('b-blue', 'BLUE', [med('BLUE', 'prev')])] },
    ]);
    const next = ok(play(s, 'A', m, onSlot('B', 'b-blue')));
    expect(slotOf(next, 'B', 'b-blue')?.status).toBe('IMMUNIZED');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
  });

  it('medicar un órgano propio conserva la carta', () => {
    const m = med('RED', 'm');
    const s = mkState([
      { id: 'A', hand: [m, ...filler(2)], body: [healthy('a-red', 'RED')], trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'B' },
    ]);
    const next = ok(play(s, 'A', m, onSlot('A', 'a-red')));
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'B').trickOrTreatCard).toBeNull();
  });

  it('QUARANTINE sobre un órgano rival transfiere la carta; sobre uno propio no', () => {
    const q = treat('QUARANTINE', 'q');
    const s = mkState([
      {
        id: 'A',
        hand: [q, ...filler(2)],
        body: [slot('a-red', 'RED', [virus('RED', 'va')])],
        trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt'),
      },
      { id: 'B', body: [slot('b-green', 'GREEN', [virus('GREEN', 'vb')])] },
    ]);
    const rival = ok(play(s, 'A', q, onSlot('B', 'b-green')));
    expect(player(rival, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(rival, 'A').trickOrTreatCard).toBeNull();
    expect(rival.decks.quarantinePile.map((c) => c.id)).toEqual(['vb']);

    const own = ok(play(s, 'A', q, onSlot('A', 'a-red')));
    expect(player(own, 'A').trickOrTreatCard?.id).toBe('tt');
    expect(player(own, 'B').trickOrTreatCard).toBeNull();
  });

  it('FAILED_EXPERIMENT en modo MEDICINE sobre un órgano ajeno transfiere la carta; en modo VIRUS no', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const make = () =>
      mkState([
        { id: 'A', hand: [fe, ...filler(2)], trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
        { id: 'B', body: [slot('b-green', 'GREEN', [virus('GREEN', 'vb')])] },
      ]);
    const asMedicine = ok(play(make(), 'A', fe, experiment('B', 'b-green', 'MEDICINE')));
    expect(slotOf(asMedicine, 'B', 'b-green')?.status).toBe('HEALTHY');
    expect(player(asMedicine, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(asMedicine, 'A').trickOrTreatCard).toBeNull();

    const asVirus = ok(play(make(), 'A', fe, experiment('B', 'b-green', 'VIRUS')));
    expect(bodyIds(asVirus, 'B')).toEqual([]);
    expect(player(asVirus, 'A').trickOrTreatCard?.id).toBe('tt');
    expect(player(asVirus, 'B').trickOrTreatCard).toBeNull();
  });

  it('el DTO sanitizado expone trickOrTreatCard del jugador y de los rivales', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([{ id: 'A', trickOrTreatCard: tt }, { id: 'B' }]);
    const dtoA = buildClientState(s, 'A', NOW);
    const dtoB = buildClientState(s, 'B', NOW);
    expect(dtoA.me.trickOrTreatCard?.id).toBe('tt');
    expect(dtoA.opponents[0]?.trickOrTreatCard).toBeNull();
    expect(dtoB.me.trickOrTreatCard).toBeNull();
    expect(dtoB.opponents[0]?.trickOrTreatCard?.id).toBe('tt');
    // No comparte referencias con el estado interno.
    expect(dtoA.me.trickOrTreatCard).not.toBe(s.players[0]!.trickOrTreatCard);
  });
});

// ---------------------------------------------------------------------------
// 4. ALIEN_TRANSPLANT y COLOR_THIEF
// ---------------------------------------------------------------------------

describe('ALIEN_TRANSPLANT (Trasplante Alienígena)', () => {
  it('intercambia órganos IMMUNIZED conservando modificadores y estado', () => {
    const at = treat('ALIEN_TRANSPLANT', 'at');
    const s = mkState([
      { id: 'A', hand: [at, ...filler(2)], body: [immunized('a-red', 'RED')] },
      { id: 'B', body: [immunized('b-blue', 'BLUE')] },
    ]);
    const next = ok(play(s, 'A', at, alien('A', 'a-red', 'B', 'b-blue')));
    expect(bodyIds(next, 'A')).toEqual(['b-blue']);
    expect(bodyIds(next, 'B')).toEqual(['a-red']);
    expect(slotOf(next, 'A', 'b-blue')?.status).toBe('IMMUNIZED');
    expect(slotOf(next, 'A', 'b-blue')?.modifiers.map((m) => m.id)).toEqual(['m1-b-blue', 'm2-b-blue']);
    expect(slotOf(next, 'B', 'a-red')?.modifiers).toHaveLength(2);
    expect(discardIds(next)).toEqual(['at']);
  });

  it('el TRANSPLANT normal sigue rechazando órganos inmunizados', () => {
    const tp = treat('TRANSPLANT', 'tp');
    const s = mkState([
      { id: 'A', hand: [tp, ...filler(2)], body: [immunized('a-red', 'RED')] },
      { id: 'B', body: [healthy('b-blue', 'BLUE')] },
    ]);
    expect(
      errorCode(
        play(s, 'A', tp, {
          firstPlayerId: 'A',
          firstSlotId: 'a-red',
          secondPlayerId: 'B',
          secondSlotId: 'b-blue',
        }),
      ),
    ).toBe('ORGAN_IMMUNIZED');
  });

  it('puede intercambiar entre dos rivales sin involucrar al jugador activo', () => {
    const at = treat('ALIEN_TRANSPLANT', 'at');
    const s = mkState([
      { id: 'A', hand: [at, ...filler(2)] },
      { id: 'B', body: [immunized('b-red', 'RED')] },
      { id: 'C', body: [healthy('c-green', 'GREEN')] },
    ]);
    const next = ok(play(s, 'A', at, alien('B', 'b-red', 'C', 'c-green')));
    expect(bodyIds(next, 'B')).toEqual(['c-green']);
    expect(bodyIds(next, 'C')).toEqual(['b-red']);
    expect(next.lastActionLog?.targets).toEqual(['B', 'C']);
  });

  it('respeta la unicidad de color y las demás restricciones', () => {
    const at = treat('ALIEN_TRANSPLANT', 'at');
    const s = mkState([
      {
        id: 'A',
        hand: [at, ...filler(2)],
        body: [healthy('a-red', 'RED'), healthy('a-green', 'GREEN')],
      },
      { id: 'B', body: [healthy('b-green', 'GREEN'), immunized('b-yellow', 'YELLOW')] },
    ]);
    // A recibiría un segundo GREEN.
    expect(errorCode(play(s, 'A', at, alien('A', 'a-red', 'B', 'b-green')))).toBe(
      'DUPLICATE_ORGAN_COLOR',
    );
    expect(errorCode(play(s, 'A', at, alien('A', 'a-red', 'A', 'a-green')))).toBe('SAME_PLAYER');
    expect(errorCode(play(s, 'A', at, alien('A', 'nope', 'B', 'b-green')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', at, null))).toBe('INVALID_TARGET');
    // Intercambio de colores distintos con un inmunizado: válido.
    expect(ok(play(s, 'A', at, alien('A', 'a-red', 'B', 'b-yellow'))).status).toBe('IN_PROGRESS');
  });
});

describe('COLOR_THIEF (Ladrones de Colores)', () => {
  it('roba el órgano IMMUNIZED del color de la carta con sus modificadores', () => {
    const ct = thief('RED', 'ct');
    const s = mkState([
      { id: 'A', hand: [ct, ...filler(2)], body: [healthy('a-green', 'GREEN')] },
      { id: 'B', body: [immunized('b-red', 'RED'), healthy('b-blue', 'BLUE')] },
    ]);
    const next = ok(play(s, 'A', ct, onSlot('B', 'b-red')));
    expect(bodyIds(next, 'A')).toEqual(['a-green', 'b-red']);
    expect(bodyIds(next, 'B')).toEqual(['b-blue']);
    expect(slotOf(next, 'A', 'b-red')?.status).toBe('IMMUNIZED');
    expect(slotOf(next, 'A', 'b-red')?.modifiers).toHaveLength(2);
    expect(discardIds(next)).toEqual(['ct']);
  });

  it('solo sirve sobre un órgano del mismo color y si no se tiene ya ese color', () => {
    const ct = thief('RED', 'ct');
    const s = mkState([
      { id: 'A', hand: [ct, ...filler(2)], body: [healthy('a-red', 'RED')] },
      {
        id: 'B',
        body: [healthy('b-red', 'RED'), healthy('b-green', 'GREEN'), healthy('b-multi', 'MULTICOLOR')],
      },
    ]);
    expect(errorCode(play(s, 'A', ct, onSlot('B', 'b-red')))).toBe('DUPLICATE_ORGAN_COLOR');
    expect(errorCode(play(s, 'A', ct, onSlot('B', 'b-green')))).toBe('INCOMPATIBLE_COLOR');
    expect(errorCode(play(s, 'A', ct, onSlot('B', 'b-multi')))).toBe('INCOMPATIBLE_COLOR');
    expect(errorCode(play(s, 'A', ct, onSlot('A', 'a-red')))).toBe('SAME_PLAYER');
    expect(errorCode(play(s, 'A', ct, onSlot('B', 'nope')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', ct, null))).toBe('INVALID_TARGET');
  });

  it('el robo puede completar la condición de victoria del ladrón', () => {
    const ct = thief('YELLOW', 'ct');
    const s = mkState([
      {
        id: 'A',
        hand: [ct, ...filler(2)],
        body: [healthy('a-red', 'RED'), healthy('a-green', 'GREEN'), healthy('a-blue', 'BLUE')],
      },
      { id: 'B', body: [immunized('b-yellow', 'YELLOW')] },
    ]);
    const next = ok(play(s, 'A', ct, onSlot('B', 'b-yellow')));
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// 5. FAILED_EXPERIMENT
// ---------------------------------------------------------------------------

describe('FAILED_EXPERIMENT (Experimento Fallido)', () => {
  const setup = (body: OrganSlot[], extra: Partial<PlayerSpec> = {}) => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], ...extra },
      { id: 'B', body },
    ]);
    return { s, fe };
  };

  it('INFECTED + VIRUS: extirpa el órgano (órgano, virus y carta al descarte)', () => {
    const { s, fe } = setup([slot('b-red', 'RED', [virus('RED', 'v1')])]);
    const next = ok(play(s, 'A', fe, experiment('B', 'b-red', 'VIRUS')));
    expect(bodyIds(next, 'B')).toEqual([]);
    expect(discardIds(next).sort()).toEqual(['fe', 'organ-b-red', 'v1']);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('INFECTED + MEDICINE: cura un virus normal (virus y carta al descarte, órgano HEALTHY)', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const own = mkState([
      {
        id: 'A',
        hand: [fe, ...filler(2)],
        body: [slot('a-red', 'RED', [virus('RED', 'v1')])],
      },
      { id: 'B' },
    ]);
    const next = ok(play(own, 'A', fe, experiment('A', 'a-red', 'MEDICINE')));
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('HEALTHY');
    expect(slotOf(next, 'A', 'a-red')?.modifiers).toEqual([]);
    expect(discardIds(next).sort()).toEqual(['fe', 'v1']);
  });

  it('INFECTED + MEDICINE con virus EVOLVED se rechaza, pero VIRUS sí lo extirpa', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], body: [slot('a-red', 'RED', [evolved('RED', 'ev')])] },
      { id: 'B' },
    ]);
    expect(errorCode(play(s, 'A', fe, experiment('A', 'a-red', 'MEDICINE')))).toBe(
      'EVOLVED_VIRUS_RESISTANT',
    );
    const next = ok(play(s, 'A', fe, experiment('A', 'a-red', 'VIRUS')));
    expect(bodyIds(next, 'A')).toEqual([]);
    expect(discardIds(next).sort()).toEqual(['ev', 'fe', 'organ-a-red']);
  });

  it('VACCINATED + VIRUS: destruye la vacuna (medicina y carta al descarte, órgano HEALTHY)', () => {
    const { s, fe } = setup([slot('b-blue', 'BLUE', [med('BLUE', 'm1')])]);
    const next = ok(play(s, 'A', fe, experiment('B', 'b-blue', 'VIRUS')));
    expect(slotOf(next, 'B', 'b-blue')?.status).toBe('HEALTHY');
    expect(slotOf(next, 'B', 'b-blue')?.modifiers).toEqual([]);
    expect(discardIds(next).sort()).toEqual(['fe', 'm1']);
  });

  it('VACCINATED + MEDICINE: inmuniza el órgano y la carta queda en modifiers', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], body: [slot('a-blue', 'BLUE', [med('BLUE', 'm1')])] },
      { id: 'B' },
    ]);
    const next = ok(play(s, 'A', fe, experiment('A', 'a-blue', 'MEDICINE')));
    const target = slotOf(next, 'A', 'a-blue')!;
    expect(target.status).toBe('IMMUNIZED');
    expect(target.modifiers.map((m) => m.id)).toEqual(['m1', 'fe']);
    expect(discardIds(next)).not.toContain('fe');
    expect(computeOrganStatus(target.modifiers)).toBe('IMMUNIZED');
  });

  it('un órgano inmunizado con FAILED_EXPERIMENT no admite virus', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], body: [slot('a-blue', 'BLUE', [med('BLUE', 'm1')])] },
      { id: 'B', hand: [virus('BLUE', 'vb'), ...filler(2)] },
    ]);
    const mid = ok(play(s, 'A', fe, experiment('A', 'a-blue', 'MEDICINE')));
    const vb = player(mid, 'B').hand[0]!;
    expect(errorCode(play(mid, 'B', vb, onSlot('A', 'a-blue')))).toBe('ORGAN_IMMUNIZED');
  });

  it('un órgano inmunizado con FAILED_EXPERIMENT cuenta para ganar', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      {
        id: 'A',
        hand: [fe, ...filler(2)],
        body: [
          slot('a-blue', 'BLUE', [med('BLUE', 'm1')]),
          healthy('a-red', 'RED'),
          healthy('a-green', 'GREEN'),
          slot('a-yellow', 'YELLOW', [virus('YELLOW', 'vy')]),
        ],
      },
      { id: 'B' },
    ]);
    const mid = ok(play(s, 'A', fe, experiment('A', 'a-yellow', 'MEDICINE')));
    expect(mid.winnerId).toBe('A');
  });

  it('al destruirse un órgano inmunizado con FAILED_EXPERIMENT la carta vuelve al descarte', () => {
    const mu = mutant('mu');
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], body: [slot('a-blue', 'BLUE', [med('BLUE', 'm1')])] },
      { id: 'B', hand: filler(3) },
    ]);
    const mid = ok(play(s, 'A', fe, experiment('A', 'a-blue', 'MEDICINE')));
    // Turno de A de nuevo con el Mutante en mano: reemplaza el órgano inmunizado.
    const withMutant: GameState = {
      ...mid,
      turnState: { ...mid.turnState, currentPlayerId: 'A' },
    };
    player(withMutant, 'A').hand[0] = mu;
    const next = ok(play(withMutant, 'A', mu, onSlot('A', 'a-blue')));
    expect(discardIds(next)).toEqual(expect.arrayContaining(['fe', 'm1', 'organ-a-blue']));
  });

  it('solo es válido sobre órganos INFECTED o VACCINATED', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)] },
      { id: 'B', body: [healthy('b-red', 'RED'), immunized('b-blue', 'BLUE')] },
    ]);
    for (const mode of ['VIRUS', 'MEDICINE'] as const) {
      expect(errorCode(play(s, 'A', fe, experiment('B', 'b-red', mode)))).toBe(
        'EXPERIMENT_INVALID_STATE',
      );
      expect(errorCode(play(s, 'A', fe, experiment('B', 'b-blue', mode)))).toBe(
        'EXPERIMENT_INVALID_STATE',
      );
    }
  });

  it('exige experimentMode y un órgano existente', () => {
    const { s, fe } = setup([slot('b-red', 'RED', [virus('RED', 'v1')])]);
    expect(errorCode(play(s, 'A', fe, onSlot('B', 'b-red')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', fe, null))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', fe, experiment('B', 'nope', 'VIRUS')))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', fe, { targetPlayerId: 'B' }))).toBe('INVALID_TARGET');
  });

  it('en modo MEDICINE sobre un órgano ajeno NO exige trickOrTreatCard (SPEC §8.5.3)', () => {
    const { s, fe } = setup([slot('b-red', 'RED', [virus('RED', 'v1')])]);
    const next = ok(play(s, 'A', fe, experiment('B', 'b-red', 'MEDICINE')));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
  });

  it('puede jugarse sobre un Mutante infectado con virus MULTICOLOR', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const mutSlot: OrganSlot = {
      slotId: 'mu-slot',
      organCard: mutant('mu-organ'),
      modifiers: [virus('MULTICOLOR', 'vm')],
      status: 'INFECTED',
    };
    const s = mkState([{ id: 'A', hand: [fe, ...filler(2)] }, { id: 'B', body: [mutSlot] }]);
    const next = ok(play(s, 'A', fe, experiment('B', 'mu-slot', 'VIRUS')));
    expect(bodyIds(next, 'B')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 6. BODY_SWAP
// ---------------------------------------------------------------------------

describe('BODY_SWAP (Cambio de Cuerpos)', () => {
  const three = () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', body: [healthy('b-green', 'GREEN')] },
      { id: 'C', body: [healthy('c-blue', 'BLUE')] },
    ]);
    return { s, bs };
  };

  it('CLOCKWISE: el cuerpo del índice i pasa al i+1', () => {
    const { s, bs } = three();
    const next = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(bodyIds(next, 'B')).toEqual(['a-red']);
    expect(bodyIds(next, 'C')).toEqual(['b-green']);
    expect(bodyIds(next, 'A')).toEqual(['c-blue']);
    expect(discardIds(next)).toEqual(['bs']);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('COUNTER_CLOCKWISE: el cuerpo del índice i pasa al i-1', () => {
    const { s, bs } = three();
    const next = ok(play(s, 'A', bs, swap('COUNTER_CLOCKWISE')));
    expect(bodyIds(next, 'C')).toEqual(['a-red']);
    expect(bodyIds(next, 'A')).toEqual(['b-green']);
    expect(bodyIds(next, 'B')).toEqual(['c-blue']);
  });

  it('con 2 jugadores equivale a intercambiar cuerpos en ambos sentidos', () => {
    for (const dir of ['CLOCKWISE', 'COUNTER_CLOCKWISE'] as const) {
      const bs = treat('BODY_SWAP', 'bs');
      const s = mkState([
        { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
        { id: 'B', body: [healthy('b-green', 'GREEN'), immunized('b-blue', 'BLUE')] },
      ]);
      const next = ok(play(s, 'A', bs, swap(dir)));
      expect(bodyIds(next, 'A')).toEqual(['b-green', 'b-blue']);
      expect(bodyIds(next, 'B')).toEqual(['a-red']);
      expect(slotOf(next, 'A', 'b-blue')?.status).toBe('IMMUNIZED');
    }
  });

  it('rota también trickOrTreatCard junto con el cuerpo', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', body: [healthy('b-green', 'GREEN')], trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt') },
      { id: 'C', body: [healthy('c-blue', 'BLUE')] },
    ]);
    const cw = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(player(cw, 'C').trickOrTreatCard?.id).toBe('tt');
    expect(player(cw, 'B').trickOrTreatCard).toBeNull();
    expect(player(cw, 'A').trickOrTreatCard).toBeNull();

    const ccw = ok(play(s, 'A', bs, swap('COUNTER_CLOCKWISE')));
    expect(player(ccw, 'A').trickOrTreatCard?.id).toBe('tt');
    expect(player(ccw, 'B').trickOrTreatCard).toBeNull();
  });

  it('evalúa la victoria tras la rotación (el cuerpo ganador llega a otro jugador)', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      {
        id: 'B',
        body: [
          healthy('b-green', 'GREEN'),
          healthy('b-blue', 'BLUE'),
          healthy('b-yellow', 'YELLOW'),
          healthy('b-multi', 'MULTICOLOR'),
        ],
      },
      { id: 'C' },
    ]);
    const next = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('C');
  });

  it('si dos jugadores cumplen la victoria tras la rotación, gana el jugador activo', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const four = (p: string) => [
      healthy(`${p}-red`, 'RED'),
      healthy(`${p}-green`, 'GREEN'),
      healthy(`${p}-blue`, 'BLUE'),
      healthy(`${p}-yellow`, 'YELLOW'),
    ];
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: four('a') },
      { id: 'B', body: four('b') },
    ]);
    const next = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(next.winnerId).toBe('A');
  });

  it('la carta trickOrTreatCard que viaja con el cuerpo ganador bloquea su victoria', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      {
        id: 'B',
        body: [
          healthy('b-green', 'GREEN'),
          healthy('b-blue', 'BLUE'),
          healthy('b-yellow', 'YELLOW'),
          healthy('b-multi', 'MULTICOLOR'),
        ],
        trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt'),
      },
      { id: 'C' },
    ]);
    const next = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(next.status).toBe('IN_PROGRESS');
    expect(player(next, 'C').trickOrTreatCard?.id).toBe('tt');
  });

  it('exige un sentido de rotación', () => {
    const { s, bs } = three();
    expect(errorCode(play(s, 'A', bs, null))).toBe('INVALID_TARGET');
    expect(errorCode(play(s, 'A', bs, { targetPlayerId: 'B' }))).toBe('INVALID_TARGET');
  });
});

// ---------------------------------------------------------------------------
// 7. APPARITION
// ---------------------------------------------------------------------------

describe('APPARITION (Aparición)', () => {
  const setup = (recovered: Card, body: OrganSlot[] = [], others: PlayerSpec[] = [{ id: 'B' }]) => {
    const ap = treat('APPARITION', 'ap');
    const x1 = filler(1)[0]!;
    const x2 = filler(1)[0]!;
    const s = mkState([{ id: 'A', hand: [ap, x1, x2], body }, ...others]);
    s.decks.discardPile = [mk('VIRUS', 'BLUE', 'NORMAL', null, 'old'), recovered];
    return { s, ap, x1, x2 };
  };

  it('requiere cartas en el descarte', () => {
    const ap = treat('APPARITION', 'ap');
    const s = mkState([{ id: 'A', hand: [ap, ...filler(2)] }, { id: 'B' }]);
    expect(errorCode(play(s, 'A', ap, null))).toBe('NO_DISCARD_CARD');
    expect(errorCode(play(s, 'A', ap, { targetPlayerId: 'B' }))).toBe('INVALID_TARGET');
  });

  it('recupera la última carta del descarte, deja APPARITION encima y abre POST_APPARITION', () => {
    const rec = organ('GREEN', 'rec');
    const { s, ap, x1, x2 } = setup(rec);
    const draw = s.decks.drawPile.length;
    const next = ok(play(s, 'A', ap, null));

    expect(handIds(next, 'A')).toEqual([x1.id, x2.id, 'rec']);
    expect(discardIds(next)).toEqual(['old', 'ap']);
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(next.turnSubPhase).toBe('POST_APPARITION');
    expect(next.remainingPlays).toBe(1);
    expect(next.apparitionCardId).toBe('rec');
    expect(next.decks.drawPile).toHaveLength(draw);
  });

  it('en POST_APPARITION solo se puede jugar la carta recuperada; DISCARD está prohibido', () => {
    const rec = organ('GREEN', 'rec');
    const { s, ap, x1 } = setup(rec);
    const mid = ok(play(s, 'A', ap, null));

    expect(errorCode(play(mid, 'A', x1, onSlot('B', 'x')))).toBe('APPARITION_CARD_ONLY');
    expect(errorCode(discard(mid, 'A', x1.id))).toBe('DISCARD_NOT_ALLOWED');
  });

  it('jugar la carta recuperada repone la mano y avanza el turno', () => {
    const rec = organ('GREEN', 'rec');
    const { s, ap } = setup(rec);
    const mid = ok(play(s, 'A', ap, null));
    const next = ok(play(mid, 'A', rec, null));

    expect(bodyIds(next, 'A')).toEqual(['slot-rec']);
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.apparitionCardId).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('END_TURN conserva la carta recuperada en la mano y avanza sin robar', () => {
    const rec = organ('GREEN', 'rec');
    const { s, ap } = setup(rec);
    const mid = ok(play(s, 'A', ap, null));
    const draw = mid.decks.drawPile.length;
    const next = ok(endTurn(mid, 'A'));

    expect(handIds(next, 'A')).toContain('rec');
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.decks.drawPile).toHaveLength(draw);
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.apparitionCardId).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(next.lastActionLog?.actionType).toBe('END_TURN');
  });

  it('END_TURN solo es válido en una sub-fase y el temporizador (autoPass) cierra POST_APPARITION', () => {
    const rec = organ('GREEN', 'rec');
    const { s, ap } = setup(rec);
    expect(errorCode(endTurn(s, 'A'))).toBe('INVALID_PHASE');

    const mid = ok(play(s, 'A', ap, null));
    const next = ok(autoPass(mid, ctx));
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(next.turnSubPhase).toBeUndefined();
    expect(handIds(next, 'A')).toContain('rec');
    expect(next.lastActionLog?.actionType).toBe('AUTO_PASS');
  });

  it('no abre POST_APPARITION si la carta recuperada no tiene jugadas (HAZMAT_SUIT)', () => {
    const { s, ap } = setup(hazmat('rec'));
    const next = ok(play(s, 'A', ap, null));
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.apparitionCardId).toBeUndefined();
    expect(handIds(next, 'A')).toContain('rec');
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('no abre POST_APPARITION si el órgano recuperado duplicaría un color propio', () => {
    const { s, ap } = setup(organ('RED', 'rec'), [healthy('a-red', 'RED')]);
    const next = ok(play(s, 'A', ap, null));
    expect(next.turnSubPhase).toBeUndefined();
    expect(handIds(next, 'A')).toContain('rec');
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('no abre POST_APPARITION si un virus recuperado no tiene órganos objetivo', () => {
    const { s, ap } = setup(virus('RED', 'rec'));
    const next = ok(play(s, 'A', ap, null));
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('una medicina recuperada abre POST_APPARITION solo si hay un órgano propio compatible', () => {
    const withOrgan = setup(med('RED', 'rec'), [healthy('a-red', 'RED')]);
    expect(ok(play(withOrgan.s, 'A', withOrgan.ap, null)).turnSubPhase).toBe('POST_APPARITION');

    const noMatch = setup(med('RED', 'rec'), [healthy('a-green', 'GREEN')]);
    expect(ok(play(noMatch.s, 'A', noMatch.ap, null)).turnSubPhase).toBeUndefined();
  });

  it('un virus recuperado jugado sobre un rival con HAZMAT_SUIT redirige y luego cierra el turno', () => {
    const rec = virus('RED', 'rec');
    const { s, ap } = setup(rec, [], [
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
      { id: 'C', body: [healthy('c-red', 'RED')] },
    ]);
    const mid = ok(play(s, 'A', ap, null));
    expect(mid.turnSubPhase).toBe('POST_APPARITION');

    const pending = ok(play(mid, 'A', rec, onSlot('B', 'b-red')));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
    const redirected = ok(react(pending, 'B', true));
    expect(redirected.turnSubPhase).toBe('MUST_REDIRECT');
    expect(redirected.resumeSubPhase).toBe('POST_APPARITION');

    const done = ok(play(redirected, 'A', rec, onSlot('C', 'c-red')));
    expect(slotOf(done, 'C', 'c-red')?.status).toBe('INFECTED');
    expect(done.turnSubPhase).toBeUndefined();
    expect(done.apparitionCardId).toBeUndefined();
    expect(done.turnState.currentPlayerId).toBe('B');
  });

  it('el DTO sanitizado expone apparitionCardId y la sub-fase', () => {
    const { s, ap } = setup(organ('GREEN', 'rec'));
    const mid = ok(play(s, 'A', ap, null));
    const dto = buildClientState(mid, 'A', NOW);
    expect(dto.turnSubPhase).toBe('POST_APPARITION');
    expect(dto.apparitionCardId).toBe('rec');
    expect(dto.remainingPlays).toBe(1);
    expect(buildClientState(s, 'A', NOW).apparitionCardId).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 8. Interacción con HAZMAT_SUIT
// ---------------------------------------------------------------------------

describe('HALLOWEEN + HAZMAT_SUIT', () => {
  it('TRICK_OR_TREAT abre PENDING_REACTION; el traje fuerza MUST_REDIRECT hacia otro rival', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([
      { id: 'A', hand: [tt, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
      { id: 'C' },
    ]);
    const pending = ok(play(s, 'A', tt, { targetPlayerId: 'B' }));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
    expect(player(pending, 'B').trickOrTreatCard).toBeNull();

    const mid = ok(react(pending, 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(mid.pendingRedirect?.excludedPlayerIds).toEqual(['B']);
    expect(errorCode(play(mid, 'A', tt, { targetPlayerId: 'B' }))).toBe('EXCLUDED_TARGET');

    const next = ok(play(mid, 'A', tt, { targetPlayerId: 'C' }));
    expect(player(next, 'C').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'B').trickOrTreatCard).toBeNull();
    expect(discardIds(next)).toEqual(['hz-b']);
  });

  it('TRICK_OR_TREAT bloqueado sin otro rival se anula y va al descarte', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([
      { id: 'A', hand: [tt, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
    ]);
    const next = ok(react(ok(play(s, 'A', tt, { targetPlayerId: 'B' })), 'B', true));
    expect(player(next, 'B').trickOrTreatCard).toBeNull();
    expect(discardIds(next)).toEqual(['hz-b', 'tt']);
    expect(player(next, 'B').hand).toHaveLength(2); // el defensor no roba
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('TRICK_OR_TREAT con el traje rechazado (useHazmat: false) se ejecuta contra el defensor', () => {
    const tt = treat('TRICK_OR_TREAT', 'tt');
    const s = mkState([
      { id: 'A', hand: [tt, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
    ]);
    const next = ok(react(ok(play(s, 'A', tt, { targetPlayerId: 'B' })), 'B', false));
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(handIds(next, 'B')).toContain('hz-b');
  });

  it('ALIEN_TRANSPLANT con un rival protegido se redirige a otro par sin el excluido', () => {
    const at = treat('ALIEN_TRANSPLANT', 'at');
    const s = mkState([
      { id: 'A', hand: [at, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [immunized('b-green', 'GREEN')] },
      { id: 'C', body: [healthy('c-blue', 'BLUE')] },
    ]);
    const attack = alien('B', 'b-green', 'C', 'c-blue');
    const pending = ok(play(s, 'A', at, attack));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);

    const mid = ok(react(pending, 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(errorCode(play(mid, 'A', at, attack))).toBe('EXCLUDED_TARGET');

    const next = ok(play(mid, 'A', at, alien('A', 'a-red', 'C', 'c-blue')));
    expect(bodyIds(next, 'A')).toEqual(['c-blue']);
    expect(bodyIds(next, 'C')).toEqual(['a-red']);
    expect(bodyIds(next, 'B')).toEqual(['b-green']);
  });

  it('COLOR_THIEF bloqueado sin otro órgano del color se anula (cuerpos intactos)', () => {
    const ct = thief('RED', 'ct');
    const s = mkState([
      { id: 'A', hand: [ct, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [immunized('b-red', 'RED')] },
    ]);
    const next = ok(react(ok(play(s, 'A', ct, onSlot('B', 'b-red'))), 'B', true));
    expect(bodyIds(next, 'B')).toEqual(['b-red']);
    expect(bodyIds(next, 'A')).toEqual([]);
    expect(discardIds(next)).toEqual(['hz-b', 'ct']);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('COLOR_THIEF bloqueado se redirige a otro rival con un órgano del mismo color', () => {
    const ct = thief('RED', 'ct');
    const s = mkState([
      { id: 'A', hand: [ct, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
      { id: 'C', body: [immunized('c-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', ct, onSlot('B', 'b-red'))), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    const next = ok(play(mid, 'A', ct, onSlot('C', 'c-red')));
    expect(bodyIds(next, 'A')).toEqual(['c-red']);
    expect(bodyIds(next, 'B')).toEqual(['b-red']);
  });

  it('FAILED_EXPERIMENT sobre un rival abre reacción; sin otro objetivo válido se anula', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)] },
      {
        id: 'B',
        hand: [hazmat('hz-b'), ...filler(2)],
        body: [slot('b-red', 'RED', [virus('RED', 'v1')])],
      },
    ]);
    const pending = ok(play(s, 'A', fe, experiment('B', 'b-red', 'VIRUS')));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
    const next = ok(react(pending, 'B', true));
    expect(bodyIds(next, 'B')).toEqual(['b-red']);
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
    expect(discardIds(next)).toEqual(['hz-b', 'fe']);
  });

  it('FAILED_EXPERIMENT bloqueado se redirige a otro órgano infectado o vacunado', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)] },
      {
        id: 'B',
        hand: [hazmat('hz-b'), ...filler(2)],
        body: [slot('b-red', 'RED', [virus('RED', 'v1')])],
      },
      { id: 'C', body: [slot('c-blue', 'BLUE', [med('BLUE', 'm1')])] },
    ]);
    const mid = ok(react(ok(play(s, 'A', fe, experiment('B', 'b-red', 'VIRUS'))), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    const candidates = enumerateRedirectTargets(mid, 'A', fe, ['B']);
    // SPEC §8.5.3: ambos modos son válidos sobre cualquier órgano INFECTED / VACCINATED.
    expect(candidates).toEqual([
      experiment('C', 'c-blue', 'VIRUS'),
      experiment('C', 'c-blue', 'MEDICINE'),
    ]);
    expect(errorCode(play(mid, 'A', fe, experiment('B', 'b-red', 'VIRUS')))).toBe('EXCLUDED_TARGET');

    const next = ok(play(mid, 'A', fe, experiment('C', 'c-blue', 'VIRUS')));
    expect(slotOf(next, 'C', 'c-blue')?.status).toBe('HEALTHY');
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
  });

  it('FAILED_EXPERIMENT sobre un órgano propio no abre ventana de reacción', () => {
    const fe = treat('FAILED_EXPERIMENT', 'fe');
    const s = mkState([
      { id: 'A', hand: [fe, ...filler(2)], body: [slot('a-red', 'RED', [virus('RED', 'v1')])] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
    ]);
    const next = ok(play(s, 'A', fe, experiment('A', 'a-red', 'MEDICINE')));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('HEALTHY');
  });

  it('BODY_SWAP abre reacción y el defensor que usa el traje queda fuera de la rotación', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-green', 'GREEN')] },
      { id: 'C', body: [healthy('c-blue', 'BLUE')] },
    ]);
    const pending = ok(play(s, 'A', bs, swap('CLOCKWISE')));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
    expect(bodyIds(pending, 'A')).toEqual(['a-red']); // aún sin ejecutar

    const next = ok(react(pending, 'B', true));
    expect(next.turnSubPhase).toBeUndefined(); // sin redirección
    expect(bodyIds(next, 'B')).toEqual(['b-green']);
    expect(bodyIds(next, 'A')).toEqual(['c-blue']);
    expect(bodyIds(next, 'C')).toEqual(['a-red']);
    expect(discardIds(next).sort()).toEqual(['bs', 'hz-b']);
    expect(player(next, 'B').hand).toHaveLength(2); // el defensor no roba
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('BODY_SWAP: el trickOrTreatCard del defensor protegido no viaja', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      {
        id: 'B',
        hand: [hazmat('hz-b'), ...filler(2)],
        body: [healthy('b-green', 'GREEN')],
        trickOrTreatCard: treat('TRICK_OR_TREAT', 'tt'),
      },
      { id: 'C', body: [healthy('c-blue', 'BLUE')] },
    ]);
    const next = ok(react(ok(play(s, 'A', bs, swap('COUNTER_CLOCKWISE'))), 'B', true));
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tt');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(player(next, 'C').trickOrTreatCard).toBeNull();
    expect(bodyIds(next, 'A')).toEqual(['c-blue']);
    expect(bodyIds(next, 'C')).toEqual(['a-red']);
  });

  it('BODY_SWAP con quedan < 2 participantes se descarta sin efecto', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-green', 'GREEN')] },
    ]);
    const next = ok(react(ok(play(s, 'A', bs, swap('CLOCKWISE'))), 'B', true));
    expect(bodyIds(next, 'A')).toEqual(['a-red']);
    expect(bodyIds(next, 'B')).toEqual(['b-green']);
    expect(discardIds(next).sort()).toEqual(['bs', 'hz-b']);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('BODY_SWAP con useHazmat: false rota a todos los jugadores', () => {
    const bs = treat('BODY_SWAP', 'bs');
    const s = mkState([
      { id: 'A', hand: [bs, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-green', 'GREEN')] },
    ]);
    const next = ok(react(ok(play(s, 'A', bs, swap('CLOCKWISE'))), 'B', false));
    expect(bodyIds(next, 'A')).toEqual(['b-green']);
    expect(bodyIds(next, 'B')).toEqual(['a-red']);
    expect(handIds(next, 'B')).toContain('hz-b');
  });

  it('MUTANT sobre el propio cuerpo no abre ventana aunque un rival tenga traje', () => {
    const mu = mutant('mu');
    const s = mkState([
      { id: 'A', hand: [mu, ...filler(2)], body: [healthy('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
    ]);
    const next = ok(play(s, 'A', mu, onSlot('A', 'a-red')));
    expect(next.pendingReaction).toBeUndefined();
    expect(bodyIds(next, 'A')).toEqual(['slot-mu']);
  });
});


// ---------------------------------------------------------------------------
// 9. TRICK_OR_TREAT + HAZMAT_SUIT: MEDICINE / QUARANTINE que transfieren la carta (SPEC §8.5.1)
// ---------------------------------------------------------------------------

describe('TRICK_OR_TREAT + HAZMAT_SUIT sobre MEDICINE / QUARANTINE', () => {
  const tot = () => treat('TRICK_OR_TREAT', 'tot');
  const experimentalMed = (id: string) => mk('MEDICINE', 'MULTICOLOR', 'EXPERIMENTAL', null, id);

  for (const kind of ['normal', 'experimental'] as const) {
    const medicine = () => (kind === 'normal' ? med('RED', 'md') : experimentalMed('md'));

    it(`MEDICINE ${kind}: B bloquea, queda sin curación ni trickOrTreatCard y A entra en MUST_REDIRECT`, () => {
      const md = medicine();
      const s = mkState([
        { id: 'A', hand: [md, ...filler(2)], body: [healthy('a-red', 'RED')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
      ]);
      const pending = ok(play(s, 'A', md, onSlot('B', 'b-red')));
      expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
      expect(handIds(pending, 'A')).not.toContain('md'); // sale temporalmente de la mano

      const mid = ok(react(pending, 'B', true));
      expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
      expect(mid.pendingRedirect?.excludedPlayerIds).toEqual(['B']);
      expect(slotOf(mid, 'B', 'b-red')?.status).toBe('HEALTHY');
      expect(slotOf(mid, 'B', 'b-red')?.modifiers).toHaveLength(0);
      expect(player(mid, 'B').trickOrTreatCard).toBeNull();
      expect(player(mid, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(discardIds(mid)).toEqual(['hz-b']);
      expect(player(mid, 'B').hand).toHaveLength(2); // el defensor no roba
      expect(errorCode(play(mid, 'A', md, onSlot('B', 'b-red')))).toBe('EXCLUDED_TARGET');
    });

    it(`MEDICINE ${kind}: redirigida a un órgano propio se aplica sin reacción y A conserva trickOrTreatCard`, () => {
      const md = medicine();
      const s = mkState([
        { id: 'A', hand: [md, ...filler(2)], body: [healthy('a-red', 'RED')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), hazmat('hz-b2'), ...filler(1)], body: [healthy('b-red', 'RED')] },
      ]);
      const mid = ok(react(ok(play(s, 'A', md, onSlot('B', 'b-red'))), 'B', true));
      const next = ok(play(mid, 'A', md, onSlot('A', 'a-red')));
      expect(next.pendingReaction).toBeUndefined(); // sin autoprotección
      expect(next.pendingRedirect).toBeUndefined();
      expect(next.turnSubPhase).toBeUndefined();
      expect(slotOf(next, 'A', 'a-red')?.status).toBe(kind === 'normal' ? 'VACCINATED' : 'IMMUNIZED');
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(player(next, 'B').trickOrTreatCard).toBeNull();
      expect(next.turnState.currentPlayerId).toBe('B');
    });
  }

  it('MEDICINE redirigida a un tercer rival C con traje encadena la defensa (excluded [B, C]) y A redirige a su órgano', () => {
    const md = med('RED', 'md');
    const s = mkState([
      { id: 'A', hand: [md, ...filler(2)], body: [healthy('a-red', 'RED')], trickOrTreatCard: tot() },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [healthy('c-red', 'RED')] },
    ]);
    const mid1 = ok(react(ok(play(s, 'A', md, onSlot('B', 'b-red'))), 'B', true));
    expect(mid1.pendingRedirect?.excludedPlayerIds).toEqual(['B']);

    const pendingC = ok(play(mid1, 'A', md, onSlot('C', 'c-red')));
    expect(pendingC.pendingReaction?.defenderIds).toEqual(['C']);
    expect(pendingC.pendingReaction?.excludedPlayerIds).toEqual(['B']);

    const mid2 = ok(react(pendingC, 'C', true));
    expect(mid2.turnSubPhase).toBe('MUST_REDIRECT');
    expect(mid2.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);
    expect(errorCode(play(mid2, 'A', md, onSlot('C', 'c-red')))).toBe('EXCLUDED_TARGET');
    expect(player(mid2, 'C').trickOrTreatCard).toBeNull();

    const next = ok(play(mid2, 'A', md, onSlot('A', 'a-red')));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('VACCINATED');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
    expect(discardIds(next)).toEqual(['hz-b', 'hz-c']);
  });

  it('MEDICINE: si tras B y C no queda ningún objetivo válido, se descarta sin efecto y A conserva trickOrTreatCard', () => {
    const md = med('RED', 'md');
    const s = mkState([
      { id: 'A', hand: [md, ...filler(2)], trickOrTreatCard: tot() }, // sin órganos propios
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [healthy('c-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', md, onSlot('B', 'b-red'))), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT'); // C sigue siendo un objetivo válido

    const next = ok(react(ok(play(mid, 'A', md, onSlot('C', 'c-red'))), 'C', true));
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.pendingRedirect).toBeUndefined();
    expect(next.pendingReaction).toBeUndefined();
    expect(discardIds(next)).toEqual(['hz-b', 'hz-c', 'md']);
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(slotOf(next, 'C', 'c-red')?.status).toBe('HEALTHY');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
    expect(player(next, 'B').trickOrTreatCard).toBeNull();
    expect(player(next, 'C').trickOrTreatCard).toBeNull();
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('MEDICINE: si B rechaza el traje (useHazmat: false) la transferencia se ejecuta normalmente', () => {
    const md = med('RED', 'md');
    const s = mkState([
      { id: 'A', hand: [md, ...filler(2)], trickOrTreatCard: tot() },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [healthy('b-red', 'RED')] },
    ]);
    const next = ok(react(ok(play(s, 'A', md, onSlot('B', 'b-red'))), 'B', false));
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('VACCINATED');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tot');
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(handIds(next, 'B')).toContain('hz-b');
  });

  it('MEDICINE sobre un rival que ya tiene trickOrTreatCard no abre reacción ni transfiere', () => {
    const md = med('RED', 'md');
    const s = mkState([
      { id: 'A', hand: [md, ...filler(2)], trickOrTreatCard: tot() },
      {
        id: 'B',
        hand: [hazmat('hz-b'), ...filler(2)],
        body: [healthy('b-red', 'RED')],
        trickOrTreatCard: treat('TRICK_OR_TREAT', 'tot-b'),
      },
    ]);
    const next = ok(play(s, 'A', md, onSlot('B', 'b-red')));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('VACCINATED');
    expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tot-b');
  });

  it('MEDICINE sobre un rival sin traje no abre reacción y transfiere la carta', () => {
    const md = med('RED', 'md');
    const s = mkState([
      { id: 'A', hand: [md, ...filler(2)], trickOrTreatCard: tot() },
      { id: 'B', hand: filler(3), body: [healthy('b-red', 'RED')] },
    ]);
    const next = ok(play(s, 'A', md, onSlot('B', 'b-red')));
    expect(next.pendingReaction).toBeUndefined();
    expect(player(next, 'B').trickOrTreatCard?.id).toBe('tot');
  });

  describe('QUARANTINE', () => {
    const infected = (slotId: string, color: CardColor, vid: string) =>
      slot(slotId, color, [virus(color, vid)]);

    it('B bloquea: su órgano sigue infectado, sin trickOrTreatCard, y A entra en MUST_REDIRECT', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)], body: [infected('a-red', 'RED', 'va')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [infected('b-red', 'RED', 'vb')] },
      ]);
      const pending = ok(play(s, 'A', q, onSlot('B', 'b-red')));
      expect(pending.pendingReaction?.defenderIds).toEqual(['B']);

      const mid = ok(react(pending, 'B', true));
      expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
      expect(mid.pendingRedirect?.excludedPlayerIds).toEqual(['B']);
      expect(slotOf(mid, 'B', 'b-red')?.status).toBe('INFECTED');
      expect(mid.decks.quarantinePile).toHaveLength(0);
      expect(player(mid, 'B').trickOrTreatCard).toBeNull();
      expect(player(mid, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(errorCode(play(mid, 'A', q, onSlot('B', 'b-red')))).toBe('EXCLUDED_TARGET');
    });

    it('redirigida a un órgano propio infectado no abre reacción y A conserva trickOrTreatCard', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)], body: [infected('a-red', 'RED', 'va')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [infected('b-red', 'RED', 'vb')] },
      ]);
      const mid = ok(react(ok(play(s, 'A', q, onSlot('B', 'b-red'))), 'B', true));
      const next = ok(play(mid, 'A', q, onSlot('A', 'a-red')));
      expect(next.pendingReaction).toBeUndefined();
      expect(slotOf(next, 'A', 'a-red')?.status).toBe('HEALTHY');
      expect(next.decks.quarantinePile.map((c) => c.id)).toEqual(['va']);
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(player(next, 'B').trickOrTreatCard).toBeNull();
    });

    it('redirigida a C con traje encadena la defensa (excluded [B, C]) y luego va a un órgano propio', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)], body: [infected('a-red', 'RED', 'va')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [infected('b-red', 'RED', 'vb')] },
        { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [infected('c-red', 'RED', 'vc')] },
      ]);
      const mid1 = ok(react(ok(play(s, 'A', q, onSlot('B', 'b-red'))), 'B', true));
      const pendingC = ok(play(mid1, 'A', q, onSlot('C', 'c-red')));
      expect(pendingC.pendingReaction?.defenderIds).toEqual(['C']);
      const mid2 = ok(react(pendingC, 'C', true));
      expect(mid2.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);

      const next = ok(play(mid2, 'A', q, onSlot('A', 'a-red')));
      expect(next.pendingReaction).toBeUndefined();
      expect(slotOf(next, 'A', 'a-red')?.status).toBe('HEALTHY');
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
      expect(slotOf(next, 'C', 'c-red')?.status).toBe('INFECTED');
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
    });

    it('sin otro objetivo válido (B y C bloquean, A sin órganos infectados) se descarta y A conserva trickOrTreatCard', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)], body: [healthy('a-red', 'RED')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [infected('b-red', 'RED', 'vb')] },
        { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [infected('c-red', 'RED', 'vc')] },
      ]);
      const mid = ok(react(ok(play(s, 'A', q, onSlot('B', 'b-red'))), 'B', true));
      expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
      const next = ok(react(ok(play(mid, 'A', q, onSlot('C', 'c-red'))), 'C', true));
      expect(next.turnSubPhase).toBeUndefined();
      expect(next.pendingRedirect).toBeUndefined();
      expect(discardIds(next)).toEqual(['hz-b', 'hz-c', 'q']);
      expect(next.decks.quarantinePile).toHaveLength(0);
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
      expect(slotOf(next, 'C', 'c-red')?.status).toBe('INFECTED');
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(next.turnState.currentPlayerId).toBe('B');
    });

    it('si A NO porta trickOrTreatCard, QUARANTINE sobre B no abre reacción aunque B tenga traje', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)] },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [infected('b-red', 'RED', 'vb')] },
      ]);
      const next = ok(play(s, 'A', q, onSlot('B', 'b-red')));
      expect(next.pendingReaction).toBeUndefined();
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
      expect(next.decks.quarantinePile.map((c) => c.id)).toEqual(['vb']);
      expect(player(next, 'B').trickOrTreatCard).toBeNull();
      expect(handIds(next, 'B')).toContain('hz-b');
    });

    it('QUARANTINE sobre un órgano propio no abre reacción aunque A porte trickOrTreatCard', () => {
      const q = treat('QUARANTINE', 'q');
      const s = mkState([
        { id: 'A', hand: [q, ...filler(2)], body: [infected('a-red', 'RED', 'va')], trickOrTreatCard: tot() },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
      ]);
      const next = ok(play(s, 'A', q, onSlot('A', 'a-red')));
      expect(next.pendingReaction).toBeUndefined();
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
    });
  });

  describe('FAILED_EXPERIMENT sobre un rival (sigue disparando la reacción)', () => {
    for (const mode of ['VIRUS', 'MEDICINE'] as const) {
      it(`modo ${mode} abre reacción con o sin trickOrTreatCard en el atacante`, () => {
        const fe = treat('FAILED_EXPERIMENT', 'fe');
        for (const trick of [null, tot()]) {
          const s = mkState([
            { id: 'A', hand: [fe, ...filler(2)], trickOrTreatCard: trick },
            {
              id: 'B',
              hand: [hazmat('hz-b'), ...filler(2)],
              body: [slot('b-red', 'RED', [virus('RED', 'vb')])],
            },
          ]);
          const pending = ok(play(s, 'A', fe, experiment('B', 'b-red', mode)));
          expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
        }
      });
    }

    it('modo MEDICINE bloqueado por B lo deja infectado, sin trickOrTreatCard, y A conserva la suya', () => {
      const fe = treat('FAILED_EXPERIMENT', 'fe');
      const s = mkState([
        { id: 'A', hand: [fe, ...filler(2)], trickOrTreatCard: tot() },
        {
          id: 'B',
          hand: [hazmat('hz-b'), ...filler(2)],
          body: [slot('b-red', 'RED', [virus('RED', 'vb')])],
        },
      ]);
      const next = ok(react(ok(play(s, 'A', fe, experiment('B', 'b-red', 'MEDICINE'))), 'B', true));
      expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
      expect(player(next, 'B').trickOrTreatCard).toBeNull();
      expect(player(next, 'A').trickOrTreatCard?.id).toBe('tot');
      expect(discardIds(next)).toEqual(['hz-b', 'fe']);
    });
  });
});

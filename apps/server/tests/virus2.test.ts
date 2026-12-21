import { describe, expect, it } from 'vitest';
import type {
  Card,
  CardColor,
  CardVariant,
  GameActionPayload,
  GameState,
  OrganSlot,
  PlayCardTarget,
  ServerPlayer,
  TreatmentType,
} from '@virus/shared';
import {
  CreateRoomSchema,
  DECK_SIZE,
  GameReactionSchema,
  VIRUS_2_DECK_SIZE,
  VIRUS_2_EXPANSION_SIZE,
  gameActionPayloadSchema,
} from '@virus/shared';
import {
  computeOrganStatus,
  createDeck,
  createInitialGameState,
  drawCards,
  generateDeck,
  processAction,
} from '../src/engine';
import type { EngineContext } from '../src/engine';
import { RoomManager } from '../src/rooms/roomManager';
import { buildClientState } from '../src/rooms/sanitizer';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ctx: EngineContext = { rng: () => 0.5, now: () => 1_700_000_000_000 };

let uid = 0;
const mk = (
  type: Card['type'],
  color: CardColor,
  variant: CardVariant = 'NORMAL',
  treatmentType: TreatmentType | null = null,
  id?: string,
): Card => ({
  id: id ?? `c${++uid}`,
  type,
  color,
  variant,
  treatmentType,
  name: `${variant}-${type}-${color}`,
});
const organ = (color: CardColor, id?: string) =>
  mk('ORGAN', color, color === 'BIONIC' ? 'BIONIC' : 'NORMAL', null, id);
const virus = (color: CardColor, variant: CardVariant = 'NORMAL', id?: string) =>
  mk('VIRUS', color, variant, null, id);
const medicine = (color: CardColor, variant: CardVariant = 'NORMAL', id?: string) =>
  mk('MEDICINE', color, variant, null, id);
const treat = (t: TreatmentType, id?: string) => mk('TREATMENT', 'NONE', 'NORMAL', t, id);

const filler = (n: number): Card[] =>
  Array.from({ length: n }, () => mk('VIRUS', 'RED', 'NORMAL', null, `filler-${++uid}`));

const slot = (slotId: string, color: CardColor, modifiers: Card[] = []): OrganSlot => ({
  slotId,
  organCard: organ(color, `organ-${slotId}`),
  modifiers,
  status: computeOrganStatus(modifiers),
});

interface PlayerSpec {
  id: string;
  hand?: Card[];
  body?: OrganSlot[];
}

function mkState(specs: PlayerSpec[], opts: { drawPile?: Card[]; discardPile?: Card[] } = {}) {
  const players: ServerPlayer[] = specs.map((s, i) => ({
    playerId: s.id,
    sessionToken: `token-${s.id}`,
    socketId: null,
    nickname: s.id,
    isHost: i === 0,
    isConnected: true,
    hand: s.hand ?? filler(3),
    body: s.body ?? [],
    trickOrTreatCard: null,
  }));
  const state: GameState = {
    roomId: 'ROOM01',
    status: 'IN_PROGRESS',
    lastActivityTimestamp: 0,
    config: {
      minPlayers: 2,
      maxPlayers: 6,
      deckMultiplier: 1,
      organsToWin: 4,
      turnTimeoutSeconds: 45,
      expansions: ['VIRUS_2'],
    },
    turnState: {
      currentPlayerId: specs[0]!.id,
      turnOrder: specs.map((s) => s.id),
      direction: 1,
      turnNumber: 1,
      turnStartedAt: 0,
    },
    decks: {
      drawPile: opts.drawPile ?? filler(40),
      discardPile: opts.discardPile ?? [],
      quarantinePile: [],
    },
    players,
    winnerId: null,
    lastActionLog: null,
  };
  return state;
}

const handWith = (...cards: Card[]): Card[] => [...cards, ...filler(3 - cards.length)];
const player = (s: GameState, id: string) => s.players.find((p) => p.playerId === id)!;
const slotOf = (s: GameState, pid: string, slotId: string) =>
  player(s, pid).body.find((x) => x.slotId === slotId);
const discardIds = (s: GameState) => s.decks.discardPile.map((c) => c.id);
const quarantineIds = (s: GameState) => s.decks.quarantinePile.map((c) => c.id);

function playCard(state: GameState, playerId: string, card: Card, target: PlayCardTarget = null) {
  const action: GameActionPayload = {
    roomId: state.roomId,
    playerId,
    actionType: 'PLAY_CARD',
    payload: { cardId: card.id, target },
  };
  return processAction(state, action, ctx);
}

function ok(result: ReturnType<typeof processAction>): GameState {
  if (!result.ok) throw new Error(`Se esperaba éxito, error: ${result.error.code}`);
  return result.state;
}

function errorCode(result: ReturnType<typeof processAction>): string {
  if (result.ok) throw new Error('Se esperaba un error');
  return result.error.code;
}

const on = (playerId: string, slotId: string) => ({
  targetPlayerId: playerId,
  targetSlotId: slotId,
});

// ---------------------------------------------------------------------------
// 1. Mazo: 68 cartas base y 101 con VIRUS_2
// ---------------------------------------------------------------------------

describe('createDeck con expansiones', () => {
  it('sin expansión genera 68 cartas NORMAL con ids únicos', () => {
    for (const deck of [createDeck(), createDeck([]), generateDeck()]) {
      expect(deck).toHaveLength(DECK_SIZE);
      expect(deck).toHaveLength(68);
      expect(new Set(deck.map((c) => c.id)).size).toBe(68);
      expect(deck.every((c) => c.variant === 'NORMAL')).toBe(true);
      expect(deck.some((c) => c.color === 'BIONIC')).toBe(false);
    }
    // HALLOWEEN aporta 12 cartas (SPEC §8.1).
    expect(createDeck(['HALLOWEEN'])).toHaveLength(80);
  });

  describe('con VIRUS_2', () => {
    const deck = createDeck(['VIRUS_2']);
    const expansion = deck.filter((c) => c.variant !== 'NORMAL' || c.id.startsWith('v2-'));
    const count = (
      pred: (c: Card) => boolean,
      from: Card[] = deck,
    ) => from.filter(pred).length;

    it('genera 101 cartas con ids únicos (68 base NORMAL + 33 de la expansión)', () => {
      expect(VIRUS_2_EXPANSION_SIZE).toBe(33);
      expect(VIRUS_2_DECK_SIZE).toBe(101);
      expect(deck).toHaveLength(101);
      expect(new Set(deck.map((c) => c.id)).size).toBe(101);
      expect(expansion).toHaveLength(33);
      // Las 68 primeras son exactamente el mazo base.
      expect(deck.slice(0, 68).map((c) => c.id)).toEqual(createDeck().map((c) => c.id));
      expect(deck.slice(0, 68).every((c) => c.variant === 'NORMAL')).toBe(true);
    });

    it('respeta el desglose exacto de las 33 cartas (SPEC §7.3)', () => {
      const v2 = deck.slice(68);
      expect(v2).toHaveLength(33);

      // ORGAN: 4 NORMAL (1 por color base) + 1 BIONIC = 5
      const organs = v2.filter((c) => c.type === 'ORGAN');
      expect(organs).toHaveLength(5);
      for (const color of ['RED', 'GREEN', 'BLUE', 'YELLOW'] as const) {
        expect(count((c) => c.color === color && c.variant === 'NORMAL', organs)).toBe(1);
      }
      expect(count((c) => c.color === 'BIONIC' && c.variant === 'BIONIC', organs)).toBe(1);

      // VIRUS EVOLVED: 2 por color base + 1 MULTICOLOR = 9
      const viruses = v2.filter((c) => c.type === 'VIRUS');
      expect(viruses).toHaveLength(9);
      expect(viruses.every((c) => c.variant === 'EVOLVED')).toBe(true);
      for (const color of ['RED', 'GREEN', 'BLUE', 'YELLOW'] as const) {
        expect(count((c) => c.color === color, viruses)).toBe(2);
      }
      expect(count((c) => c.color === 'MULTICOLOR', viruses)).toBe(1);

      // MEDICINE EXPERIMENTAL: 1 por color base + 3 MULTICOLOR = 7
      const medicines = v2.filter((c) => c.type === 'MEDICINE');
      expect(medicines).toHaveLength(7);
      expect(medicines.every((c) => c.variant === 'EXPERIMENTAL')).toBe(true);
      for (const color of ['RED', 'GREEN', 'BLUE', 'YELLOW'] as const) {
        expect(count((c) => c.color === color, medicines)).toBe(1);
      }
      expect(count((c) => c.color === 'MULTICOLOR', medicines)).toBe(3);

      // TREATMENT: 4 + 2 + 2 + 4 = 12, todos NORMAL
      const treatments = v2.filter((c) => c.type === 'TREATMENT');
      expect(treatments).toHaveLength(12);
      expect(treatments.every((c) => c.variant === 'NORMAL' && c.color === 'NONE')).toBe(true);
      expect(count((c) => c.treatmentType === 'HAZMAT_SUIT', treatments)).toBe(4);
      expect(count((c) => c.treatmentType === 'SECOND_OPINION', treatments)).toBe(2);
      expect(count((c) => c.treatmentType === 'OVERTIME', treatments)).toBe(2);
      expect(count((c) => c.treatmentType === 'QUARANTINE', treatments)).toBe(4);
    });

    it('el total por tipo del mazo combinado cuadra', () => {
      expect(count((c) => c.type === 'ORGAN')).toBe(26);
      expect(count((c) => c.type === 'VIRUS')).toBe(26);
      expect(count((c) => c.type === 'MEDICINE')).toBe(27);
      expect(count((c) => c.type === 'TREATMENT')).toBe(22);
    });
  });

  it('createInitialGameState con VIRUS_2 baraja 101 cartas y conserva config.expansions', () => {
    const players = [
      { playerId: 'A', sessionToken: 'ta', socketId: null, nickname: 'A', isHost: true },
      { playerId: 'B', sessionToken: 'tb', socketId: null, nickname: 'B', isHost: false },
    ];
    const state = createInitialGameState('ROOM01', players, ctx, { expansions: ['VIRUS_2'] });
    expect(state.config.expansions).toEqual(['VIRUS_2']);
    expect(state.decks.drawPile).toHaveLength(101 - 6);
    expect(state.decks.quarantinePile).toEqual([]);

    const base = createInitialGameState('ROOM01', players, ctx);
    expect(base.config.expansions).toEqual([]);
    expect(base.decks.drawPile).toHaveLength(62);
  });
});

// ---------------------------------------------------------------------------
// 2. Órgano Biónico
// ---------------------------------------------------------------------------

describe('Órgano Biónico', () => {
  it('se juega en el cuerpo y cuenta como órgano sano para la victoria', () => {
    const bionic = organ('BIONIC', 'bionic-1');
    const s = mkState([
      {
        id: 'A',
        hand: handWith(bionic),
        body: [slot('r', 'RED'), slot('g', 'GREEN'), slot('b', 'BLUE')],
      },
      { id: 'B' },
    ]);
    const next = ok(playCard(s, 'A', bionic));
    expect(slotOf(next, 'A', 'slot-bionic-1')?.status).toBe('HEALTHY');
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('A');
  });

  it('no se puede tener dos órganos biónicos en el cuerpo', () => {
    const bionic = organ('BIONIC', 'bionic-2');
    const s = mkState([{ id: 'A', hand: handWith(bionic), body: [slot('x', 'BIONIC')] }, { id: 'B' }]);
    expect(errorCode(playCard(s, 'A', bionic))).toBe('DUPLICATE_ORGAN_COLOR');
  });

  it('no puede recibir VIRUS (normal, evolucionado ni multicolor)', () => {
    for (const v of [virus('RED'), virus('RED', 'EVOLVED'), virus('MULTICOLOR'), virus('MULTICOLOR', 'EVOLVED')]) {
      const s = mkState([{ id: 'A', hand: handWith(v) }, { id: 'B', body: [slot('bio', 'BIONIC')] }]);
      expect(errorCode(playCard(s, 'A', v, on('B', 'bio')))).toBe('BIONIC_ORGAN_PROTECTED');
    }
  });

  it('no puede recibir MEDICINE (normal, experimental ni multicolor)', () => {
    for (const m of [
      medicine('RED'),
      medicine('MULTICOLOR'),
      medicine('RED', 'EXPERIMENTAL'),
      medicine('MULTICOLOR', 'EXPERIMENTAL'),
    ]) {
      const s = mkState([{ id: 'A', hand: handWith(m), body: [slot('bio', 'BIONIC')] }, { id: 'B' }]);
      expect(errorCode(playCard(s, 'A', m, on('A', 'bio')))).toBe('BIONIC_ORGAN_PROTECTED');
    }
  });

  it('no puede recibir virus por CONTAGION', () => {
    const contagion = treat('CONTAGION');
    const v = virus('RED');
    const s = mkState([
      { id: 'A', hand: handWith(contagion), body: [slot('inf', 'RED', [v])] },
      { id: 'B', body: [slot('bio', 'BIONIC')] },
    ]);
    const res = playCard(s, 'A', contagion, {
      transfers: [{ fromSlotId: 'inf', toPlayerId: 'B', toSlotId: 'bio' }],
    });
    expect(errorCode(res)).toBe('BIONIC_ORGAN_PROTECTED');
  });

  it('puede ser robado con ORGAN_THIEF', () => {
    const thief = treat('ORGAN_THIEF');
    const s = mkState([{ id: 'A', hand: handWith(thief) }, { id: 'B', body: [slot('bio', 'BIONIC')] }]);
    const next = ok(playCard(s, 'A', thief, on('B', 'bio')));
    expect(slotOf(next, 'A', 'bio')?.status).toBe('HEALTHY');
    expect(player(next, 'B').body).toHaveLength(0);
  });

  it('puede ser trasplantado con TRANSPLANT', () => {
    const transplant = treat('TRANSPLANT');
    const s = mkState([
      { id: 'A', hand: handWith(transplant), body: [slot('r', 'RED')] },
      { id: 'B', body: [slot('bio', 'BIONIC')] },
    ]);
    const next = ok(
      playCard(s, 'A', transplant, {
        firstPlayerId: 'A',
        firstSlotId: 'r',
        secondPlayerId: 'B',
        secondSlotId: 'bio',
      }),
    );
    expect(slotOf(next, 'A', 'bio')).toBeDefined();
    expect(slotOf(next, 'B', 'r')).toBeDefined();
  });

  it('puede ser intercambiado con MEDICAL_ERROR', () => {
    const medicalError = treat('MEDICAL_ERROR');
    const s = mkState([
      { id: 'A', hand: handWith(medicalError), body: [slot('r', 'RED')] },
      { id: 'B', body: [slot('bio', 'BIONIC')] },
    ]);
    const next = ok(playCard(s, 'A', medicalError, { targetPlayerId: 'B' }));
    expect(slotOf(next, 'A', 'bio')).toBeDefined();
    expect(slotOf(next, 'B', 'r')).toBeDefined();
  });

  it('nunca está IMMUNIZED: su estado permanente es HEALTHY', () => {
    const bionic = organ('BIONIC', 'bionic-3');
    const s = mkState([{ id: 'A', hand: handWith(bionic) }, { id: 'B' }]);
    const next = ok(playCard(s, 'A', bionic));
    expect(slotOf(next, 'A', 'slot-bionic-3')).toMatchObject({ status: 'HEALTHY', modifiers: [] });
  });
});

// ---------------------------------------------------------------------------
// 3. Virus Evolucionado
// ---------------------------------------------------------------------------

describe('Virus Evolucionado', () => {
  it('infecta un órgano sano', () => {
    const v = virus('RED', 'EVOLVED');
    const s = mkState([{ id: 'A', hand: handWith(v) }, { id: 'B', body: [slot('r', 'RED')] }]);
    const next = ok(playCard(s, 'A', v, on('B', 'r')));
    expect(slotOf(next, 'B', 'r')?.status).toBe('INFECTED');
    expect(slotOf(next, 'B', 'r')?.modifiers[0]?.variant).toBe('EVOLVED');
  });

  it('destruye una vacuna normal (ambas cartas al descarte)', () => {
    const v = virus('RED', 'EVOLVED', 'ev-1');
    const med = medicine('RED', 'NORMAL', 'med-1');
    const s = mkState([{ id: 'A', hand: handWith(v) }, { id: 'B', body: [slot('r', 'RED', [med])] }]);
    const next = ok(playCard(s, 'A', v, on('B', 'r')));
    expect(slotOf(next, 'B', 'r')).toMatchObject({ status: 'HEALTHY', modifiers: [] });
    expect(discardIds(next)).toEqual(expect.arrayContaining(['ev-1', 'med-1']));
  });

  it('extirpa un órgano infectado (organ + virus previo + evolucionado al descarte)', () => {
    const v = virus('RED', 'EVOLVED', 'ev-2');
    const prev = virus('RED', 'NORMAL', 'prev');
    const s = mkState([
      { id: 'A', hand: handWith(v) },
      { id: 'B', body: [slot('r', 'RED', [prev])] },
    ]);
    const next = ok(playCard(s, 'A', v, on('B', 'r')));
    expect(player(next, 'B').body).toHaveLength(0);
    expect(discardIds(next)).toEqual(expect.arrayContaining(['ev-2', 'prev', 'organ-r']));
  });

  it('una Medicina NORMAL no puede curar un órgano infectado con Virus Evolucionado', () => {
    for (const color of ['RED', 'MULTICOLOR'] as const) {
      const med = medicine(color, 'NORMAL');
      const s = mkState([
        { id: 'A', hand: handWith(med), body: [slot('r', 'RED', [virus('RED', 'EVOLVED')])] },
        { id: 'B' },
      ]);
      expect(errorCode(playCard(s, 'A', med, on('A', 'r')))).toBe('EVOLVED_VIRUS_RESISTANT');
    }
  });

  it('una Medicina NORMAL sí cura un virus normal (contraste)', () => {
    const med = medicine('RED', 'NORMAL', 'med-n');
    const v = virus('RED', 'NORMAL', 'v-n');
    const s = mkState([{ id: 'A', hand: handWith(med), body: [slot('r', 'RED', [v])] }, { id: 'B' }]);
    const next = ok(playCard(s, 'A', med, on('A', 'r')));
    expect(slotOf(next, 'A', 'r')?.status).toBe('HEALTHY');
    expect(discardIds(next)).toEqual(expect.arrayContaining(['med-n', 'v-n']));
  });

  it('una Medicina EXPERIMENTAL compatible cura el Virus Evolucionado (ambos al descarte)', () => {
    const med = medicine('RED', 'EXPERIMENTAL', 'exp-1');
    const v = virus('RED', 'EVOLVED', 'ev-3');
    const s = mkState([{ id: 'A', hand: handWith(med), body: [slot('r', 'RED', [v])] }, { id: 'B' }]);
    const next = ok(playCard(s, 'A', med, on('A', 'r')));
    expect(slotOf(next, 'A', 'r')).toMatchObject({ status: 'HEALTHY', modifiers: [] });
    expect(discardIds(next)).toEqual(expect.arrayContaining(['exp-1', 'ev-3']));
  });

  it('una Medicina EXPERIMENTAL de otro color no cura el virus evolucionado, salvo que sea MULTICOLOR', () => {
    const wrong = medicine('BLUE', 'EXPERIMENTAL');
    const body = () => [slot('r', 'RED', [virus('RED', 'EVOLVED')])];
    const s1 = mkState([{ id: 'A', hand: handWith(wrong), body: body() }, { id: 'B' }]);
    expect(errorCode(playCard(s1, 'A', wrong, on('A', 'r')))).toBe('INCOMPATIBLE_COLOR');

    const multi = medicine('MULTICOLOR', 'EXPERIMENTAL');
    const s2 = mkState([{ id: 'A', hand: handWith(multi), body: body() }, { id: 'B' }]);
    expect(slotOf(ok(playCard(s2, 'A', multi, on('A', 'r'))), 'A', 'r')?.status).toBe('HEALTHY');

    // Virus evolucionado multicolor: cualquier medicina experimental lo cura.
    const blue = medicine('BLUE', 'EXPERIMENTAL');
    const s3 = mkState([
      { id: 'A', hand: handWith(blue), body: [slot('r', 'RED', [virus('MULTICOLOR', 'EVOLVED')])] },
      { id: 'B' },
    ]);
    expect(slotOf(ok(playCard(s3, 'A', blue, on('A', 'r'))), 'A', 'r')?.status).toBe('HEALTHY');
  });
});

// ---------------------------------------------------------------------------
// 4. Medicina Experimental
// ---------------------------------------------------------------------------

describe('Medicina Experimental', () => {
  it('sobre órgano sano propio inmuniza al instante', () => {
    const med = medicine('RED', 'EXPERIMENTAL', 'exp-2');
    const s = mkState([{ id: 'A', hand: handWith(med), body: [slot('r', 'RED')] }, { id: 'B' }]);
    const next = ok(playCard(s, 'A', med, on('A', 'r')));
    const target = slotOf(next, 'A', 'r')!;
    expect(target.status).toBe('IMMUNIZED');
    expect(target.modifiers.map((m) => m.id)).toEqual(['exp-2']);
  });

  it('sobre órgano vacunado compatible también inmuniza', () => {
    const med = medicine('RED', 'EXPERIMENTAL', 'exp-3');
    const vaccine = medicine('RED', 'NORMAL', 'vac-1');
    const s = mkState([
      { id: 'A', hand: handWith(med), body: [slot('r', 'RED', [vaccine])] },
      { id: 'B' },
    ]);
    const next = ok(playCard(s, 'A', med, on('A', 'r')));
    expect(slotOf(next, 'A', 'r')?.status).toBe('IMMUNIZED');
    expect(slotOf(next, 'A', 'r')?.modifiers.map((m) => m.id)).toEqual(['vac-1', 'exp-3']);
  });

  it('un órgano inmunizado por experimental no puede ser infectado y cuenta para la victoria', () => {
    const med = medicine('RED', 'EXPERIMENTAL');
    const s = mkState([
      {
        id: 'A',
        hand: handWith(med),
        body: [slot('r', 'RED'), slot('g', 'GREEN'), slot('b', 'BLUE'), slot('y', 'YELLOW', [virus('YELLOW')])],
      },
      { id: 'B' },
    ]);
    // 3 sanos + 1 infectado: aún no gana.
    const next = ok(playCard(s, 'A', med, on('A', 'r')));
    expect(next.status).toBe('IN_PROGRESS');

    const attacker = virus('RED', 'EVOLVED');
    const s2 = mkState([{ id: 'A' }, { id: 'B', hand: handWith(attacker), body: [] }]);
    s2.players[0]!.body = [next.players[0]!.body[0]!];
    s2.turnState.currentPlayerId = 'B';
    expect(errorCode(playCard(s2, 'B', attacker, on('A', 'r')))).toBe('ORGAN_IMMUNIZED');
  });

  it('sobre órgano infectado con virus NORMAL lo cura (ambos al descarte, queda HEALTHY)', () => {
    const med = medicine('GREEN', 'EXPERIMENTAL', 'exp-4');
    const v = virus('GREEN', 'NORMAL', 'v-4');
    const s = mkState([{ id: 'A', hand: handWith(med), body: [slot('g', 'GREEN', [v])] }, { id: 'B' }]);
    const next = ok(playCard(s, 'A', med, on('A', 'g')));
    expect(slotOf(next, 'A', 'g')).toMatchObject({ status: 'HEALTHY', modifiers: [] });
    expect(discardIds(next)).toEqual(expect.arrayContaining(['exp-4', 'v-4']));
  });

  it('solo puede jugarse sobre el cuerpo propio', () => {
    const med = medicine('RED', 'EXPERIMENTAL');
    const s = mkState([{ id: 'A', hand: handWith(med) }, { id: 'B', body: [slot('r', 'RED')] }]);
    expect(errorCode(playCard(s, 'A', med, on('B', 'r')))).toBe('INVALID_TARGET');
  });

  it('una experimental de color incompatible es rechazada', () => {
    const med = medicine('BLUE', 'EXPERIMENTAL');
    const s = mkState([{ id: 'A', hand: handWith(med), body: [slot('r', 'RED')] }, { id: 'B' }]);
    expect(errorCode(playCard(s, 'A', med, on('A', 'r')))).toBe('INCOMPATIBLE_COLOR');
  });
});

// ---------------------------------------------------------------------------
// 5. QUARANTINE
// ---------------------------------------------------------------------------

describe('Tratamiento QUARANTINE', () => {
  it.each([
    ['NORMAL', 'propio'],
    ['EVOLVED', 'propio'],
    ['NORMAL', 'rival'],
    ['EVOLVED', 'rival'],
  ] as const)('retira un virus %s de un órgano %s y lo envía a quarantinePile', (variant, owner) => {
    const q = treat('QUARANTINE', 'q-1');
    const v = virus('RED', variant, 'v-q');
    const infected = slot('r', 'RED', [v]);
    const ownerId = owner === 'propio' ? 'A' : 'B';
    const s = mkState([
      { id: 'A', hand: handWith(q), body: owner === 'propio' ? [infected] : [] },
      { id: 'B', body: owner === 'rival' ? [infected] : [] },
    ]);

    const next = ok(playCard(s, 'A', q, on(ownerId, 'r')));
    expect(slotOf(next, ownerId, 'r')).toMatchObject({ status: 'HEALTHY', modifiers: [] });
    expect(quarantineIds(next)).toEqual(['v-q']);
    expect(discardIds(next)).toContain('q-1');
    expect(discardIds(next)).not.toContain('v-q');
    // Conservación de cartas: el estado original no se muta.
    expect(s.decks.quarantinePile).toHaveLength(0);
    expect(slotOf(s, ownerId, 'r')?.status).toBe('INFECTED');
  });

  it('rechaza órganos que no están INFECTED', () => {
    const q = treat('QUARANTINE');
    const sHealthy = mkState([{ id: 'A', hand: handWith(q) }, { id: 'B', body: [slot('r', 'RED')] }]);
    expect(errorCode(playCard(sHealthy, 'A', q, on('B', 'r')))).toBe('ORGAN_NOT_INFECTED');

    const sVaccinated = mkState([
      { id: 'A', hand: handWith(q) },
      { id: 'B', body: [slot('r', 'RED', [medicine('RED')])] },
    ]);
    expect(errorCode(playCard(sVaccinated, 'A', q, on('B', 'r')))).toBe('ORGAN_NOT_INFECTED');
  });

  it('requiere un objetivo de órgano válido', () => {
    const q = treat('QUARANTINE');
    const s = mkState([{ id: 'A', hand: handWith(q) }, { id: 'B' }]);
    expect(errorCode(playCard(s, 'A', q, null))).toBe('INVALID_TARGET');
    expect(errorCode(playCard(s, 'A', q, on('B', 'nope')))).toBe('INVALID_TARGET');
    expect(errorCode(playCard(s, 'A', q, { targetPlayerId: 'B' }))).toBe('INVALID_TARGET');
  });

  it('la zona de cuarentena nunca se recicla al robar con el mazo agotado', () => {
    const quarantined = virus('RED', 'EVOLVED', 'v-out');
    const q = treat('QUARANTINE');
    const s = mkState(
      [{ id: 'A', hand: handWith(q) }, { id: 'B', body: [slot('r', 'RED', [quarantined])] }],
      { drawPile: [], discardPile: filler(5) },
    );
    const next = ok(playCard(s, 'A', q, on('B', 'r')));
    expect(quarantineIds(next)).toEqual(['v-out']);
    const allInPlay = [
      ...next.decks.drawPile,
      ...next.decks.discardPile,
      ...next.players.flatMap((p) => p.hand),
    ];
    expect(allInPlay.map((c) => c.id)).not.toContain('v-out');

    const { decks } = drawCards(next.decks, 10, ctx.rng);
    expect(decks.quarantinePile.map((c) => c.id)).toEqual(['v-out']);
  });

  it('el órgano curado con Cuarentena vuelve a contar para la victoria', () => {
    const q = treat('QUARANTINE');
    const s = mkState([
      { id: 'A', hand: handWith(q), body: [slot('r', 'RED'), slot('g', 'GREEN'), slot('b', 'BLUE')] },
      { id: 'B', body: [slot('y', 'YELLOW', [virus('YELLOW', 'EVOLVED')])] },
    ]);
    s.players[0]!.body.push(slot('m', 'MULTICOLOR', [virus('MULTICOLOR', 'EVOLVED')]));
    const next = ok(playCard(s, 'A', q, on('A', 'm')));
    expect(next.status).toBe('FINISHED');
    expect(next.winnerId).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// 6. Contratos de fase (END_TURN) y tratamientos pendientes de la Misión 9B
// ---------------------------------------------------------------------------

describe('END_TURN y tratamientos de la 9B', () => {
  const endTurn = (state: GameState, playerId: string) =>
    processAction(
      state,
      { roomId: state.roomId, playerId, actionType: 'END_TURN' },
      ctx,
    );

  it('END_TURN se rechaza fuera de SECOND_OPINION / OVERTIME', () => {
    const s = mkState([{ id: 'A' }, { id: 'B' }]);
    expect(errorCode(endTurn(s, 'A'))).toBe('INVALID_PHASE');
  });

  it.each(['POST_SECOND_OPINION', 'OVERTIME'] as const)(
    'END_TURN en %s roba hasta 3, limpia la sub-fase y pasa el turno',
    (phase) => {
      const s = mkState([{ id: 'A', hand: filler(1) }, { id: 'B' }]);
      s.turnSubPhase = phase;
      if (phase === 'OVERTIME') s.remainingPlays = 1;
      const next = ok(endTurn(s, 'A'));
      expect(player(next, 'A').hand).toHaveLength(3);
      expect(next.turnState.currentPlayerId).toBe('B');
      expect(next.turnSubPhase).toBeUndefined();
      expect(next.remainingPlays).toBeUndefined();
      expect(next.lastActionLog?.actionType).toBe('END_TURN');
    },
  );

  it('DISCARD está prohibido durante POST_SECOND_OPINION y OVERTIME', () => {
    const s = mkState([{ id: 'A' }, { id: 'B' }]);
    s.turnSubPhase = 'POST_SECOND_OPINION';
    const res = processAction(
      s,
      {
        roomId: s.roomId,
        playerId: 'A',
        actionType: 'DISCARD',
        payload: { cardIds: [player(s, 'A').hand[0]!.id] },
      },
      ctx,
    );
    expect(errorCode(res)).toBe('DISCARD_NOT_ALLOWED');
  });

  it('HAZMAT_SUIT no puede jugarse en el turno propio (solo descartarse)', () => {
    const hazmat = treat('HAZMAT_SUIT', 'hz-1');
    const s = mkState([{ id: 'A', hand: handWith(hazmat) }, { id: 'B' }]);
    expect(errorCode(playCard(s, 'A', hazmat))).toBe('HAZMAT_REACTION_ONLY');
    const res = processAction(
      s,
      { roomId: s.roomId, playerId: 'A', actionType: 'DISCARD', payload: { cardIds: ['hz-1'] } },
      ctx,
    );
    expect(discardIds(ok(res))).toContain('hz-1');
  });

  it('cualquier acción con pendingReaction activa se rechaza', () => {
    const s = mkState([{ id: 'A' }, { id: 'B' }]);
    s.pendingReaction = {
      attackerId: 'A',
      defenderIds: ['B'],
      attackCard: virus('RED'),
      target: null,
      expiresAt: 1,
      isRedirected: false,
      openedAt: 0,
      responses: {},
    };
    expect(errorCode(endTurn(s, 'A'))).toBe('REACTION_PENDING');
  });
});

// ---------------------------------------------------------------------------
// 7. Esquemas Zod
// ---------------------------------------------------------------------------

describe('Esquemas de expansiones, END_TURN y game:reaction', () => {
  it('CreateRoomSchema: expansions default [] y acepta VIRUS_2', () => {
    expect(CreateRoomSchema.parse({ nickname: 'Ana' }).expansions).toEqual([]);
    expect(CreateRoomSchema.parse({ nickname: 'Ana', expansions: ['VIRUS_2'] }).expansions).toEqual([
      'VIRUS_2',
    ]);
    expect(
      CreateRoomSchema.parse({ nickname: 'Ana', expansions: ['VIRUS_2', 'VIRUS_2'] }).expansions,
    ).toEqual(['VIRUS_2']);
    expect(CreateRoomSchema.safeParse({ nickname: 'Ana', expansions: ['NOPE'] }).success).toBe(false);
  });

  it('gameActionPayloadSchema acepta END_TURN (con o sin payload vacío) y rechaza extras', () => {
    const base = { roomId: 'ABCDEF', playerId: 'p1', actionType: 'END_TURN' };
    expect(gameActionPayloadSchema.safeParse(base).success).toBe(true);
    expect(gameActionPayloadSchema.safeParse({ ...base, payload: {} }).success).toBe(true);
    expect(gameActionPayloadSchema.safeParse({ ...base, payload: { x: 1 } }).success).toBe(false);
  });

  it('game:reaction valida { roomId, useHazmat, cardId? }', () => {
    expect(GameReactionSchema.safeParse({ roomId: 'ABCDEF', useHazmat: false }).success).toBe(true);
    expect(
      GameReactionSchema.safeParse({ roomId: 'ABCDEF', useHazmat: true, cardId: 'c1' }).success,
    ).toBe(true);
    expect(GameReactionSchema.safeParse({ roomId: 'ABCDEF' }).success).toBe(false);
    expect(GameReactionSchema.safeParse({ roomId: 'ABCDEF', useHazmat: 'yes' }).success).toBe(false);
    expect(
      GameReactionSchema.safeParse({ roomId: 'ABCDEF', useHazmat: true, extra: 1 }).success,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 8. Sanitizer y salas (room:create, rematch)
// ---------------------------------------------------------------------------

describe('Sanitizer y rematch con expansiones', () => {
  it('buildClientState expone quarantinePile y config.expansions sin filtrar el mazo', () => {
    const s = mkState([{ id: 'A' }, { id: 'B' }]);
    const v = virus('RED', 'EVOLVED', 'v-pub');
    s.decks.quarantinePile.push(v);
    const dto = buildClientState(s, 'A', 0);
    expect(dto.decks.quarantinePile.map((c) => c.id)).toEqual(['v-pub']);
    expect(dto.config.expansions).toEqual(['VIRUS_2']);
    expect(dto).not.toHaveProperty('decks.drawPile');
    expect(dto.turnSubPhase).toBeUndefined();
    expect(dto.pendingReaction).toBeUndefined();

    // Copia defensiva: mutar el DTO no altera el estado interno.
    dto.decks.quarantinePile.length = 0;
    dto.config.expansions.length = 0;
    expect(s.decks.quarantinePile).toHaveLength(1);
    expect(s.config.expansions).toEqual(['VIRUS_2']);
  });

  it('buildClientState propaga turnSubPhase, remainingPlays y pendingReaction cuando existen', () => {
    const s = mkState([{ id: 'A' }, { id: 'B' }]);
    s.turnSubPhase = 'OVERTIME';
    s.remainingPlays = 2;
    const dto = buildClientState(s, 'B', 0);
    expect(dto.turnSubPhase).toBe('OVERTIME');
    expect(dto.remainingPlays).toBe(2);
  });

  it('room:create propaga expansions y toRoomUpdated las expone', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('Host', 'sock-0', 45, ['VIRUS_2']);
    if (!created.ok) throw new Error('createRoom failed');
    expect(created.room.state.config.expansions).toEqual(['VIRUS_2']);
    expect(created.room.state.decks.quarantinePile).toEqual([]);
    expect(manager.toRoomUpdated(created.room).config).toEqual({
      turnTimeoutSeconds: 45,
      expansions: ['VIRUS_2'],
      maxPlayers: 6,
    });
    const plain = manager.createRoom('Otro', 'sock-9');
    if (!plain.ok) throw new Error('createRoom failed');
    expect(plain.room.state.config.expansions).toEqual([]);
  });

  it('game:start con VIRUS_2 reparte un mazo de 101 cartas', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('Host', 'sock-0', 45, ['VIRUS_2']);
    if (!created.ok) throw new Error('createRoom failed');
    const roomId = created.room.roomId;
    manager.joinRoom(roomId, 'P1', 'sock-1');
    const started = manager.startGame(roomId, created.player.playerId);
    if (!started.ok) throw new Error('startGame failed');
    const { state } = started.room;
    const total =
      state.decks.drawPile.length +
      state.decks.discardPile.length +
      state.players.reduce((n, p) => n + p.hand.length, 0);
    expect(total).toBe(101);
  });

  it('game:rematch conserva expansions, regenera las 101 cartas y vacía quarantinePile', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('Host', 'sock-0', 45, ['VIRUS_2']);
    if (!created.ok) throw new Error('createRoom failed');
    const roomId = created.room.roomId;
    manager.joinRoom(roomId, 'P1', 'sock-1');
    manager.startGame(roomId, created.player.playerId);

    // Simula una partida con cartas en cuarentena, descarte y órganos en mesa.
    const { room } = created;
    room.state.decks.quarantinePile.push(virus('RED', 'EVOLVED', 'v-old'));
    room.state.decks.discardPile.push(...room.state.decks.drawPile.splice(0, 10));
    room.state.players[0]!.body.push(slot('x', 'RED'));
    room.state.status = 'FINISHED';

    const rematch = manager.startRematch(roomId, created.player.playerId);
    if (!rematch.ok) throw new Error('rematch failed');
    const { state } = rematch.room;
    expect(state.status).toBe('IN_PROGRESS');
    expect(state.config.expansions).toEqual(['VIRUS_2']);
    expect(state.decks.quarantinePile).toEqual([]);
    expect(state.decks.discardPile).toEqual([]);
    expect(state.players.every((p) => p.body.length === 0 && p.hand.length === 3)).toBe(true);

    const all = [
      ...state.decks.drawPile,
      ...state.decks.discardPile,
      ...state.decks.quarantinePile,
      ...state.players.flatMap((p) => p.hand),
    ];
    expect(all).toHaveLength(101);
    expect(new Set(all.map((c) => c.id)).size).toBe(101);
    expect(all.map((c) => c.id)).not.toContain('v-old');
  });

  it('game:rematch sin expansión mantiene el mazo de 68 cartas', () => {
    const manager = new RoomManager();
    const created = manager.createRoom('Host', 'sock-0');
    if (!created.ok) throw new Error('createRoom failed');
    const roomId = created.room.roomId;
    manager.joinRoom(roomId, 'P1', 'sock-1');
    manager.startGame(roomId, created.player.playerId);
    created.room.state.status = 'FINISHED';
    const rematch = manager.startRematch(roomId, created.player.playerId);
    if (!rematch.ok) throw new Error('rematch failed');
    const { state } = rematch.room;
    const total = state.decks.drawPile.length + state.players.reduce((n, p) => n + p.hand.length, 0);
    expect(total).toBe(68);
    expect(state.config.expansions).toEqual([]);
  });
});


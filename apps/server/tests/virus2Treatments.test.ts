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
import { HAZMAT_REACTION_TIMEOUT_MS } from '@virus/shared';
import {
  autoPass,
  computeOrganStatus,
  enumerateRedirectTargets,
  expireReaction,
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
  id: id ?? `t${++uid}`,
  type,
  color,
  variant,
  treatmentType,
  name: `${variant}-${type}-${color}`,
});
const organ = (color: CardColor, id?: string) => mk('ORGAN', color, 'NORMAL', null, id);
const virus = (color: CardColor, id?: string) => mk('VIRUS', color, 'NORMAL', null, id);
const treat = (t: TreatmentType, id?: string) => mk('TREATMENT', 'NONE', 'NORMAL', t, id);
const hazmat = (id?: string) => treat('HAZMAT_SUIT', id);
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
    trickOrTreatCard: null,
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
      expansions: ['VIRUS_2'],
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

// ---------------------------------------------------------------------------
// SECOND_OPINION
// ---------------------------------------------------------------------------

describe('SECOND_OPINION', () => {
  const setup = (bHand: Card[] = filler(3)) => {
    const so = treat('SECOND_OPINION', 'so');
    const a1 = organ('RED', 'a1');
    const a2 = organ('GREEN', 'a2');
    const s = mkState([{ id: 'A', hand: [so, a1, a2] }, { id: 'B', hand: bHand }]);
    return { s, so, a1, a2 };
  };

  it('intercambia las manos restantes, descarta la carta y abre POST_SECOND_OPINION sin robar', () => {
    const { s, so } = setup([organ('BLUE', 'b1'), organ('YELLOW', 'b2'), virus('RED', 'b3')]);
    const draw = s.decks.drawPile.length;
    const next = ok(play(s, 'A', so, { targetPlayerId: 'B' }));

    expect(handIds(next, 'A')).toEqual(['b1', 'b2', 'b3']);
    expect(handIds(next, 'B')).toEqual(['a1', 'a2']);
    expect(discardIds(next)).toEqual(['so']);
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(next.turnSubPhase).toBe('POST_SECOND_OPINION');
    expect(next.remainingPlays).toBe(1);
    expect(next.decks.drawPile).toHaveLength(draw);
  });

  it('rechaza como objetivo al propio jugador o a uno inexistente', () => {
    const { s, so } = setup();
    expect(errorCode(play(s, 'A', so, { targetPlayerId: 'A' }))).toBe('SAME_PLAYER');
    expect(errorCode(play(s, 'A', so, { targetPlayerId: 'Z' }))).toBe('PLAYER_NOT_FOUND');
    expect(errorCode(play(s, 'A', so, null))).toBe('INVALID_TARGET');
  });

  it('jugar 1 carta recibida repone la mano a 3 y avanza; el rival conserva las cartas recibidas', () => {
    const { s, so } = setup([organ('BLUE', 'b1'), organ('YELLOW', 'b2'), virus('RED', 'b3')]);
    const mid = ok(play(s, 'A', so, { targetPlayerId: 'B' }));
    const next = ok(play(mid, 'A', player(mid, 'A').hand[0]!));

    expect(next.turnSubPhase).toBeUndefined();
    expect(next.remainingPlays).toBeUndefined();
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(player(next, 'A').body.map((x) => x.slotId)).toEqual(['slot-b1']);
    expect(next.turnState.currentPlayerId).toBe('B');
    // B empieza su turno con las 2 cartas que recibió (no repone hasta terminar su turno).
    expect(handIds(next, 'B')).toEqual(['a1', 'a2']);
  });

  it('END_TURN repone hasta 3 y pasa el turno', () => {
    const { s, so } = setup([organ('BLUE', 'b1'), organ('YELLOW', 'b2')]);
    const mid = ok(play(s, 'A', so, { targetPlayerId: 'B' }));
    expect(player(mid, 'A').hand).toHaveLength(2);

    const next = ok(endTurn(mid, 'A'));
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.lastActionLog?.actionType).toBe('END_TURN');
  });

  it('DISCARD está prohibido en POST_SECOND_OPINION', () => {
    const { s, so } = setup();
    const mid = ok(play(s, 'A', so, { targetPlayerId: 'B' }));
    const id = player(mid, 'A').hand[0]!.id;
    expect(errorCode(discard(mid, 'A', id))).toBe('DISCARD_NOT_ALLOWED');
  });

  it('si el intercambio deja al jugador con 0 cartas, repone a 3 y avanza sin sub-fase', () => {
    const { s, so } = setup([]);
    const next = ok(play(s, 'A', so, { targetPlayerId: 'B' }));
    expect(next.turnSubPhase).toBeUndefined();
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(handIds(next, 'B')).toEqual(['a1', 'a2']);
  });

  it('el timeout del turno (autoPass) en POST_SECOND_OPINION repone a 3 sin descartar', () => {
    const { s, so } = setup([organ('BLUE', 'b1'), organ('YELLOW', 'b2')]);
    const mid = ok(play(s, 'A', so, { targetPlayerId: 'B' }));
    const next = ok(autoPass(mid, ctx));
    expect(handIds(next, 'A').slice(0, 2)).toEqual(['b1', 'b2']);
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(next.turnSubPhase).toBeUndefined();
    expect(discardIds(next)).toEqual(['so']);
  });
});

// ---------------------------------------------------------------------------
// OVERTIME
// ---------------------------------------------------------------------------

describe('OVERTIME', () => {
  const setup = (extra: Card[] = [organ('RED', 'o1'), organ('GREEN', 'o2')]) => {
    const ot = treat('OVERTIME', 'ot');
    const s = mkState([{ id: 'A', hand: [ot, ...extra] }, { id: 'B' }]);
    return { s, ot };
  };

  it('activa OVERTIME con remainingPlays = 2 sin robar', () => {
    const { s, ot } = setup();
    const draw = s.decks.drawPile.length;
    const next = ok(play(s, 'A', ot));
    expect(next.turnSubPhase).toBe('OVERTIME');
    expect(next.remainingPlays).toBe(2);
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(handIds(next, 'A')).toEqual(['o1', 'o2']);
    expect(discardIds(next)).toEqual(['ot']);
    expect(next.decks.drawPile).toHaveLength(draw);
  });

  it('rechaza un objetivo no nulo', () => {
    const { s, ot } = setup();
    expect(errorCode(play(s, 'A', ot, { targetPlayerId: 'B' }))).toBe('INVALID_TARGET');
  });

  it('permite jugar 2 cartas seguidas sin robar y luego cierra el turno', () => {
    const { s, ot } = setup();
    const draw = s.decks.drawPile.length;
    const s1 = ok(play(s, 'A', ot));

    const s2 = ok(play(s1, 'A', player(s1, 'A').hand[0]!));
    expect(s2.turnSubPhase).toBe('OVERTIME');
    expect(s2.remainingPlays).toBe(1);
    expect(player(s2, 'A').hand).toHaveLength(1);
    expect(s2.decks.drawPile).toHaveLength(draw); // sin robo entre jugadas
    expect(s2.turnState.currentPlayerId).toBe('A');

    const s3 = ok(play(s2, 'A', player(s2, 'A').hand[0]!));
    expect(s3.turnSubPhase).toBeUndefined();
    expect(s3.remainingPlays).toBeUndefined();
    expect(player(s3, 'A').body.map((x) => x.slotId)).toEqual(['slot-o1', 'slot-o2']);
    expect(player(s3, 'A').hand).toHaveLength(3);
    expect(s3.turnState.currentPlayerId).toBe('B');
  });

  it('END_TURN cierra anticipadamente, repone a 3 y avanza', () => {
    const { s, ot } = setup();
    const s1 = ok(play(s, 'A', ot));
    const s2 = ok(play(s1, 'A', player(s1, 'A').hand[0]!));
    const s3 = ok(endTurn(s2, 'A'));
    expect(player(s3, 'A').hand).toHaveLength(3);
    expect(s3.turnState.currentPlayerId).toBe('B');
    expect(s3.turnSubPhase).toBeUndefined();
    expect(s3.remainingPlays).toBeUndefined();
  });

  it('DISCARD está prohibido durante OVERTIME', () => {
    const { s, ot } = setup();
    const s1 = ok(play(s, 'A', ot));
    expect(errorCode(discard(s1, 'A', player(s1, 'A').hand[0]!.id))).toBe('DISCARD_NOT_ALLOWED');
  });

  it('remainingPlays se limita a las cartas en mano; con la mano vacía cierra y roba 3', () => {
    const solo = setup([organ('RED', 'o1')]);
    const s1 = ok(play(solo.s, 'A', solo.ot));
    expect(s1.remainingPlays).toBe(1);

    const empty = setup([]);
    const closed = ok(play(empty.s, 'A', empty.ot));
    expect(closed.turnSubPhase).toBeUndefined();
    expect(player(closed, 'A').hand).toHaveLength(3);
    expect(closed.turnState.currentPlayerId).toBe('B');
  });

  it('un OVERTIME encadenado suma 2 jugadas, limitado a las cartas en mano', () => {
    const ot1 = treat('OVERTIME', 'ot1');
    const ot2 = treat('OVERTIME', 'ot2');
    const hand = [ot1, ot2, organ('RED', 'o1'), organ('GREEN', 'o2'), organ('BLUE', 'o3')];
    const s = mkState([{ id: 'A', hand }, { id: 'B' }]);
    const s1 = ok(play(s, 'A', ot1));
    expect(s1.remainingPlays).toBe(2);
    const s2 = ok(play(s1, 'A', ot2));
    expect(s2.turnSubPhase).toBe('OVERTIME');
    expect(s2.remainingPlays).toBe(3); // min(2 + 2, 3 cartas en mano)
  });

  it('la victoria se verifica dentro de OVERTIME', () => {
    const ot = treat('OVERTIME', 'ot');
    const s = mkState([
      {
        id: 'A',
        hand: [ot, organ('BLUE', 'o4'), ...filler(1)],
        body: [slot('r', 'RED'), slot('g', 'GREEN'), slot('y', 'YELLOW')],
      },
      { id: 'B' },
    ]);
    const s1 = ok(play(s, 'A', ot));
    const s2 = ok(play(s1, 'A', player(s1, 'A').hand[0]!));
    expect(s2.status).toBe('FINISHED');
    expect(s2.winnerId).toBe('A');
  });

  it('el timeout del turno en OVERTIME cierra el turno reponiendo a 3', () => {
    const { s, ot } = setup();
    const s1 = ok(play(s, 'A', ot));
    const next = ok(autoPass(s1, ctx));
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(handIds(next, 'A').slice(0, 2)).toEqual(['o1', 'o2']);
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(next.turnSubPhase).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// HAZMAT_SUIT - apertura de la ventana de reacción
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT: ventana de reacción', () => {
  const duel = () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    return { s, atk };
  };
  const hit = { targetPlayerId: 'B', targetSlotId: 'b-red' };

  it('sin HAZMAT_SUIT en los rivales afectados la jugada se ejecuta de inmediato', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', body: [slot('b-red', 'RED')] },
    ]);
    const next = ok(play(s, 'A', atk, hit));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('un rival con HAZMAT_SUIT que no es afectado no abre ventana', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat(), ...filler(2)] },
    ]);
    const next = ok(play(s, 'A', atk, { targetPlayerId: 'A', targetSlotId: 'a-red' }));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('INFECTED');
  });

  it('un defensor desconectado no abre ventana (equivale a useHazmat: false)', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat(), ...filler(2)], body: [slot('b-red', 'RED')], isConnected: false },
    ]);
    const next = ok(play(s, 'A', atk, hit));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
  });

  it('pausa el turno: retira la carta atacante de la mano y guarda pendingReaction (12 s)', () => {
    const { s, atk } = duel();
    const next = ok(play(s, 'A', atk, hit));

    expect(next.pendingReaction).toMatchObject({
      attackerId: 'A',
      defenderIds: ['B'],
      isRedirected: false,
      expiresAt: NOW + HAZMAT_REACTION_TIMEOUT_MS,
    });
    expect(next.pendingReaction?.attackCard.id).toBe('atk');
    expect(handIds(next, 'A')).not.toContain('atk');
    expect(player(next, 'A').hand).toHaveLength(2);
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(discardIds(next)).toEqual([]);
  });

  it('rechaza cualquier acción del atacante mientras la reacción está pendiente', () => {
    const { s, atk } = duel();
    const pending = ok(play(s, 'A', atk, hit));
    expect(errorCode(discard(pending, 'A', player(pending, 'A').hand[0]!.id))).toBe('REACTION_PENDING');
    expect(errorCode(endTurn(pending, 'A'))).toBe('REACTION_PENDING');
    expect(errorCode(autoPass(pending, ctx))).toBe('REACTION_PENDING');
  });

  it('useHazmat: false ejecuta el ataque original y avanza el turno', () => {
    const { s, atk } = duel();
    const next = ok(react(ok(play(s, 'A', atk, hit)), 'B', false));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
    expect(handIds(next, 'B')).toContain('hz-b');
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('el vencimiento del plazo (expireReaction) deja pasar el ataque', () => {
    const { s, atk } = duel();
    const next = ok(expireReaction(ok(play(s, 'A', atk, hit)), ctx));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
    expect(handIds(next, 'B')).toContain('hz-b');
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('devuelve al turno el tiempo que estuvo en pausa (turnStartedAt se desplaza)', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const later: EngineContext = { ...ctx, now: () => NOW + 5_000 };
    const pending = ok(play(s, 'A', atk, hit));
    const mid = ok(processReaction(pending, 'B', { useHazmat: true }, later));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(mid.turnState.turnStartedAt).toBe(NOW + 5_000);
  });

  it('valida quién puede reaccionar y con qué carta', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    expect(errorCode(react(s, 'B', false))).toBe('NO_PENDING_REACTION');
    const pending = ok(play(s, 'A', atk, hit));
    expect(errorCode(react(pending, 'A', true))).toBe('NOT_A_DEFENDER');
    expect(errorCode(react(pending, 'B', true, 'no-existe'))).toBe('INVALID_REACTION');
    const filler0 = player(pending, 'B').hand[1]!.id;
    expect(errorCode(react(pending, 'B', true, filler0))).toBe('INVALID_REACTION');
  });
});

// ---------------------------------------------------------------------------
// HAZMAT_SUIT contra jugadas dirigidas
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT contra jugadas dirigidas', () => {
  const hitB = { targetPlayerId: 'B', targetSlotId: 'b-red' };

  it('el defensor descarta el traje SIN robar y el atacante entra en MUST_REDIRECT (autoinfección)', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const drawBefore = s.decks.drawPile.length;
    const next = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));

    expect(next.pendingReaction).toBeUndefined();
    expect(discardIds(next)).toEqual(['hz-b']);
    expect(player(next, 'B').hand).toHaveLength(2); // no roba carta
    expect(next.decks.drawPile).toHaveLength(drawBefore);
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');

    expect(next.turnSubPhase).toBe('MUST_REDIRECT');
    expect(next.pendingRedirect).toEqual({
      card: atk,
      excludedPlayerIds: ['B'],
      isRedirected: true,
    });
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(handIds(next, 'A')).toContain('atk'); // la carta vuelve a la mano del atacante
    expect(player(next, 'A').hand).toHaveLength(3);
  });

  it('en MUST_REDIRECT solo vale la carta bloqueada, hacia un objetivo no excluido', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));

    const other = player(mid, 'A').hand.find((c) => c.id !== 'atk')!;
    expect(errorCode(play(mid, 'A', other, hitB))).toBe('REDIRECT_REQUIRED');
    expect(errorCode(play(mid, 'A', atk, hitB))).toBe('EXCLUDED_TARGET');
    expect(errorCode(discard(mid, 'A', other.id))).toBe('DISCARD_NOT_ALLOWED');
    expect(errorCode(endTurn(mid, 'A'))).toBe('INVALID_PHASE');
  });

  it('autoinfección: si solo el atacante tiene ese órgano, redirige contra su propio órgano', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    const next = ok(play(mid, 'A', atk, { targetPlayerId: 'A', targetSlotId: 'a-red' }));

    expect(slotOf(next, 'A', 'a-red')?.status).toBe('INFECTED');
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.pendingRedirect).toBeUndefined();
    expect(next.pendingReaction).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(discardIds(next)).toEqual(['hz-b']);
  });

  it('sin ningún otro objetivo válido la carta se descarta sin efecto y el turno continúa', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const next = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));

    expect(next.turnSubPhase).toBeUndefined();
    expect(next.pendingRedirect).toBeUndefined();
    expect(discardIds(next)).toEqual(['hz-b', 'atk']);
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(player(next, 'B').hand).toHaveLength(2);
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('defensas encadenadas: la redirección hacia otro rival con traje abre una nueva reacción', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(enumerateRedirectTargets(mid, 'A', atk, ['B'])).toEqual([
      { targetPlayerId: 'C', targetSlotId: 'c-red' },
    ]);

    const reacting = ok(play(mid, 'A', atk, { targetPlayerId: 'C', targetSlotId: 'c-red' }));
    expect(reacting.pendingReaction).toMatchObject({
      attackerId: 'A',
      defenderIds: ['C'],
      isRedirected: true,
      excludedPlayerIds: ['B'],
    });
    expect(reacting.turnSubPhase).toBeUndefined();
    expect(reacting.pendingRedirect).toBeUndefined();

    // Si C no usa el traje, la jugada redirigida se ejecuta con normalidad.
    const declined = ok(react(reacting, 'C', false));
    expect(slotOf(declined, 'C', 'c-red')?.status).toBe('INFECTED');
    expect(handIds(declined, 'C')).toContain('hz-c');
    expect(declined.turnState.currentPlayerId).toBe('B');
  });

  it('cadena B → C → D: ambos trajes se acumulan en excludedPlayerIds y A solo puede ir a D', () => {
    const tot = treat('TRICK_OR_TREAT', 'tot');
    const s = mkState([
      { id: 'A', hand: [tot, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)] },
      { id: 'D', hand: filler(3) },
    ]);
    const afterB = ok(react(ok(play(s, 'A', tot, { targetPlayerId: 'B' })), 'B', true));
    expect(afterB.pendingRedirect?.excludedPlayerIds).toEqual(['B']);

    const reacting = ok(play(afterB, 'A', tot, { targetPlayerId: 'C' }));
    expect(reacting.pendingReaction).toMatchObject({
      defenderIds: ['C'],
      isRedirected: true,
      excludedPlayerIds: ['B'],
    });

    const afterC = ok(react(reacting, 'C', true));
    expect(afterC.pendingReaction).toBeUndefined();
    expect(afterC.turnSubPhase).toBe('MUST_REDIRECT');
    expect(afterC.pendingRedirect).toEqual({
      card: tot,
      excludedPlayerIds: ['B', 'C'],
      isRedirected: true,
    });
    expect(discardIds(afterC)).toEqual(['hz-b', 'hz-c']);
    expect(enumerateRedirectTargets(afterC, 'A', tot, ['B', 'C'])).toEqual([
      { targetPlayerId: 'D' },
    ]);
    expect(errorCode(play(afterC, 'A', tot, { targetPlayerId: 'B' }))).toBe('EXCLUDED_TARGET');
    expect(errorCode(play(afterC, 'A', tot, { targetPlayerId: 'C' }))).toBe('EXCLUDED_TARGET');

    const done = ok(play(afterC, 'A', tot, { targetPlayerId: 'D' }));
    expect(player(done, 'D').trickOrTreatCard?.id).toBe('tot');
    expect(done.pendingRedirect).toBeUndefined();
    expect(done.turnState.currentPlayerId).toBe('B');
  });

  it('cadena con MEDICAL_ERROR: B y C se protegen y A solo puede redirigir a D', () => {
    const me = treat('MEDICAL_ERROR', 'me');
    const s = mkState([
      { id: 'A', hand: [me, ...filler(2)], body: [slot('a-green', 'GREEN')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-blue', 'BLUE')] },
      { id: 'D', hand: filler(3), body: [slot('d-yel', 'YELLOW')] },
    ]);
    const afterB = ok(react(ok(play(s, 'A', me, { targetPlayerId: 'B' })), 'B', true));
    const afterC = ok(react(ok(play(afterB, 'A', me, { targetPlayerId: 'C' })), 'C', true));
    expect(afterC.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);
    expect(enumerateRedirectTargets(afterC, 'A', me, ['B', 'C'])).toEqual([
      { targetPlayerId: 'D' },
    ]);
  });

  it('3 jugadores: si B y C se protegen en cadena de TRICK_OR_TREAT no quedan objetivos y se descarta', () => {
    const tot = treat('TRICK_OR_TREAT', 'tot');
    const s = mkState([
      { id: 'A', hand: [tot, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)] },
    ]);
    const afterB = ok(react(ok(play(s, 'A', tot, { targetPlayerId: 'B' })), 'B', true));
    expect(afterB.turnSubPhase).toBe('MUST_REDIRECT');
    const reacting = ok(play(afterB, 'A', tot, { targetPlayerId: 'C' }));
    const next = ok(react(reacting, 'C', true));

    expect(next.pendingReaction).toBeUndefined();
    expect(next.pendingRedirect).toBeUndefined();
    expect(next.turnSubPhase).toBeUndefined();
    expect(discardIds(next)).toEqual(['hz-b', 'hz-c', 'tot']);
    expect(player(next, 'A').trickOrTreatCard).toBeNull();
    expect(player(next, 'B').trickOrTreatCard).toBeNull();
    expect(player(next, 'C').trickOrTreatCard).toBeNull();
    expect(player(next, 'A').hand).toHaveLength(3);
    expect(player(next, 'B').hand).toHaveLength(2);
    expect(player(next, 'C').hand).toHaveLength(2);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('3 jugadores: tras B y C en cadena, A queda obligado a autoinfectarse y su HAZMAT_SUIT no abre reacción', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, hazmat('hz-a'), ...filler(1)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-red', 'RED')] },
    ]);
    const afterB = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    const reacting = ok(play(afterB, 'A', atk, { targetPlayerId: 'C', targetSlotId: 'c-red' }));
    expect(reacting.pendingReaction?.defenderIds).toEqual(['C']);
    const afterC = ok(react(reacting, 'C', true));

    expect(afterC.turnSubPhase).toBe('MUST_REDIRECT');
    expect(afterC.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);
    expect(enumerateRedirectTargets(afterC, 'A', atk, ['B', 'C'])).toEqual([
      { targetPlayerId: 'A', targetSlotId: 'a-red' },
    ]);

    const done = ok(play(afterC, 'A', atk, { targetPlayerId: 'A', targetSlotId: 'a-red' }));
    expect(done.pendingReaction).toBeUndefined(); // A no se autoprotege
    expect(slotOf(done, 'A', 'a-red')?.status).toBe('INFECTED');
    expect(handIds(done, 'A')).toContain('hz-a');
    expect(slotOf(done, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(slotOf(done, 'C', 'c-red')?.status).toBe('HEALTHY');
    expect(done.turnState.currentPlayerId).toBe('B');
  });

  it('TRANSPLANT: B protegido y luego C protegido al redirigir hacia C y D acumula [B, C]', () => {
    const tp = treat('TRANSPLANT', 'tp');
    const s = mkState([
      { id: 'A', hand: [tp, ...filler(2)], body: [slot('a-blue', 'BLUE')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-yel', 'YELLOW')] },
      { id: 'D', hand: filler(3), body: [slot('d-grn', 'GREEN')] },
    ]);
    const toBD = {
      firstPlayerId: 'B',
      firstSlotId: 'b-red',
      secondPlayerId: 'D',
      secondSlotId: 'd-grn',
    };
    const toCD = {
      firstPlayerId: 'C',
      firstSlotId: 'c-yel',
      secondPlayerId: 'D',
      secondSlotId: 'd-grn',
    };
    const afterB = ok(react(ok(play(s, 'A', tp, toBD)), 'B', true));
    expect(afterB.pendingRedirect?.excludedPlayerIds).toEqual(['B']);

    const reacting = ok(play(afterB, 'A', tp, toCD));
    expect(reacting.pendingReaction).toMatchObject({
      defenderIds: ['C'],
      isRedirected: true,
      excludedPlayerIds: ['B'],
    });
    const afterC = ok(react(reacting, 'C', true));
    expect(afterC.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);
    expect(errorCode(play(afterC, 'A', tp, toCD))).toBe('EXCLUDED_TARGET');
    expect(enumerateRedirectTargets(afterC, 'A', tp, ['B', 'C'])).toEqual([
      {
        firstPlayerId: 'A',
        firstSlotId: 'a-blue',
        secondPlayerId: 'D',
        secondSlotId: 'd-grn',
      },
    ]);
  });

  it('ALIEN_TRANSPLANT: B protegido y luego C protegido al redirigir hacia C y D acumula [B, C]', () => {
    const at = treat('ALIEN_TRANSPLANT', 'at');
    const s = mkState([
      { id: 'A', hand: [at, ...filler(2)], body: [slot('a-blue', 'BLUE')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-yel', 'YELLOW')] },
      { id: 'D', hand: filler(3), body: [slot('d-grn', 'GREEN')] },
    ]);
    const toBD = {
      sourcePlayerId: 'B',
      sourceSlotId: 'b-red',
      targetPlayerId: 'D',
      targetSlotId: 'd-grn',
    };
    const toCD = {
      sourcePlayerId: 'C',
      sourceSlotId: 'c-yel',
      targetPlayerId: 'D',
      targetSlotId: 'd-grn',
    };
    const afterB = ok(react(ok(play(s, 'A', at, toBD)), 'B', true));
    expect(afterB.pendingRedirect?.excludedPlayerIds).toEqual(['B']);
    const reacting = ok(play(afterB, 'A', at, toCD));
    expect(reacting.pendingReaction?.defenderIds).toEqual(['C']);
    const afterC = ok(react(reacting, 'C', true));
    expect(afterC.pendingRedirect?.excludedPlayerIds).toEqual(['B', 'C']);
    expect(enumerateRedirectTargets(afterC, 'A', at, ['B', 'C'])).toEqual([
      {
        sourcePlayerId: 'A',
        sourceSlotId: 'a-blue',
        targetPlayerId: 'D',
        targetSlotId: 'd-grn',
      },
    ]);
  });

  it('la autoinfección tampoco abre ventana aunque otro rival tenga traje', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    const next = ok(play(mid, 'A', atk, { targetPlayerId: 'A', targetSlotId: 'a-red' }));
    expect(next.pendingReaction).toBeUndefined();
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('INFECTED');
  });

  it('TRANSPLANT con un rival protegido: se redirige hacia otro par sin el excluido', () => {
    const tp = treat('TRANSPLANT', 'tp');
    const s = mkState([
      { id: 'A', hand: [tp, ...filler(2)], body: [slot('a-blue', 'BLUE')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: filler(3), body: [slot('c-yel', 'YELLOW')] },
    ]);
    const target = {
      firstPlayerId: 'B',
      firstSlotId: 'b-red',
      secondPlayerId: 'C',
      secondSlotId: 'c-yel',
    };
    const pending = ok(play(s, 'A', tp, target));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);

    const mid = ok(react(pending, 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(mid.pendingRedirect?.excludedPlayerIds).toEqual(['B']);
    // Mismo trasplante que involucra a B: rechazado.
    expect(errorCode(play(mid, 'A', tp, target))).toBe('EXCLUDED_TARGET');

    const next = ok(
      play(mid, 'A', tp, {
        firstPlayerId: 'A',
        firstSlotId: 'a-blue',
        secondPlayerId: 'C',
        secondSlotId: 'c-yel',
      }),
    );
    expect(player(next, 'A').body.map((x) => x.slotId)).toEqual(['c-yel']);
    expect(player(next, 'C').body.map((x) => x.slotId)).toEqual(['a-blue']);
    expect(player(next, 'B').body.map((x) => x.slotId)).toEqual(['b-red']);
  });

  it('MEDICAL_ERROR bloqueado sin otro objetivo se anula (cuerpos intactos)', () => {
    const me = treat('MEDICAL_ERROR', 'me');
    const s = mkState([
      { id: 'A', hand: [me, ...filler(2)], body: [slot('a-green', 'GREEN')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const next = ok(react(ok(play(s, 'A', me, { targetPlayerId: 'B' })), 'B', true));
    expect(discardIds(next)).toEqual(['hz-b', 'me']);
    expect(player(next, 'A').body.map((x) => x.slotId)).toEqual(['a-green']);
    expect(player(next, 'B').body.map((x) => x.slotId)).toEqual(['b-red']);
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('SECOND_OPINION bloqueado sin otro objetivo se anula y NO abre POST_SECOND_OPINION', () => {
    const so = treat('SECOND_OPINION', 'so');
    const s = mkState([
      { id: 'A', hand: [so, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
    ]);
    const aHand = handIds(s, 'A').slice(1);
    const next = ok(react(ok(play(s, 'A', so, { targetPlayerId: 'B' })), 'B', true));
    expect(next.turnSubPhase).toBeUndefined();
    expect(discardIds(next)).toEqual(['hz-b', 'so']);
    expect(handIds(next, 'A').slice(0, 2)).toEqual(aHand); // sin intercambio
    expect(next.turnState.currentPlayerId).toBe('B');
  });

  it('SECOND_OPINION bloqueado con un tercer jugador se redirige y luego abre POST_SECOND_OPINION', () => {
    const so = treat('SECOND_OPINION', 'so');
    const s = mkState([
      { id: 'A', hand: [so, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)] },
      { id: 'C', hand: [organ('RED', 'c1'), organ('GREEN', 'c2'), organ('BLUE', 'c3')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', so, { targetPlayerId: 'B' })), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    const next = ok(play(mid, 'A', so, { targetPlayerId: 'C' }));
    expect(handIds(next, 'A')).toEqual(['c1', 'c2', 'c3']);
    expect(next.turnSubPhase).toBe('POST_SECOND_OPINION');
    expect(next.turnState.currentPlayerId).toBe('A');
  });

  it('CONTAGION con todos los defensores en false se ejecuta; con uno en true exige redirigir', () => {
    const ct = treat('CONTAGION', 'ct');
    const make = () =>
      mkState([
        { id: 'A', hand: [ct, ...filler(2)], body: [slot('a-red', 'RED', [virus('RED', 'v1')])] },
        { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
        { id: 'C', hand: filler(3), body: [slot('c-red', 'RED')] },
      ]);
    const toB = { transfers: [{ fromSlotId: 'a-red', toPlayerId: 'B', toSlotId: 'b-red' }] };

    const declined = ok(react(ok(play(make(), 'A', ct, toB)), 'B', false));
    expect(slotOf(declined, 'B', 'b-red')?.status).toBe('INFECTED');

    const blocked = ok(react(ok(play(make(), 'A', ct, toB)), 'B', true));
    expect(blocked.turnSubPhase).toBe('MUST_REDIRECT');
    const toC = { transfers: [{ fromSlotId: 'a-red', toPlayerId: 'C', toSlotId: 'c-red' }] };
    const done = ok(play(blocked, 'A', ct, toC));
    expect(slotOf(done, 'C', 'c-red')?.status).toBe('INFECTED');
    expect(slotOf(done, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(slotOf(done, 'A', 'a-red')?.status).toBe('HEALTHY');
  });

  it('espera la respuesta de todos los defensores antes de resolver (TRANSPLANT con dos rivales)', () => {
    const tp = treat('TRANSPLANT', 'tp');
    const s = mkState([
      { id: 'A', hand: [tp, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-yel', 'YELLOW')] },
    ]);
    const target = {
      firstPlayerId: 'B',
      firstSlotId: 'b-red',
      secondPlayerId: 'C',
      secondSlotId: 'c-yel',
    };
    const pending = ok(play(s, 'A', tp, target));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B', 'C']);

    const afterB = ok(react(pending, 'B', false));
    expect(afterB.pendingReaction).toBeDefined(); // falta C
    expect(errorCode(react(afterB, 'B', true))).toBe('ALREADY_RESPONDED');

    const done = ok(react(afterB, 'C', false));
    expect(done.pendingReaction).toBeUndefined();
    expect(player(done, 'B').body.map((x) => x.slotId)).toEqual(['c-yel']);
    expect(player(done, 'C').body.map((x) => x.slotId)).toEqual(['b-red']);
  });
});

// ---------------------------------------------------------------------------
// Preservación de OVERTIME y MUST_REDIRECT con timeout
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT dentro de OVERTIME y timeout de MUST_REDIRECT', () => {
  const overtimeState = () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, organ('GREEN', 'og')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-red', 'RED')] },
    ]);
    s.turnSubPhase = 'OVERTIME';
    s.remainingPlays = 2;
    return { s, atk };
  };
  const hitB = { targetPlayerId: 'B', targetSlotId: 'b-red' };

  it('con la reacción abierta conserva la sub-fase y no descuenta jugadas', () => {
    const { s, atk } = overtimeState();
    const pending = ok(play(s, 'A', atk, hitB));
    expect(pending.turnSubPhase).toBe('OVERTIME');
    expect(pending.remainingPlays).toBe(2);
  });

  it('ataque que pasa (useHazmat: false) descuenta una jugada y retoma OVERTIME', () => {
    const { s, atk } = overtimeState();
    const next = ok(react(ok(play(s, 'A', atk, hitB)), 'B', false));
    expect(next.turnSubPhase).toBe('OVERTIME');
    expect(next.remainingPlays).toBe(1);
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('INFECTED');
  });

  it('anulación sin objetivos: retoma OVERTIME con las jugadas restantes', () => {
    const { s, atk } = overtimeState();
    s.players = s.players.filter((p) => p.playerId !== 'C'); // sin otro objetivo posible
    s.turnState.turnOrder = ['A', 'B'];
    const next = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    expect(next.turnSubPhase).toBe('OVERTIME');
    expect(next.remainingPlays).toBe(1);
    expect(discardIds(next)).toEqual(['hz-b', 'atk']);
    expect(next.turnState.currentPlayerId).toBe('A');
  });

  it('tras la redirección vuelve a OVERTIME en lugar de cerrar el turno', () => {
    const { s, atk } = overtimeState();
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    expect(mid.turnSubPhase).toBe('MUST_REDIRECT');
    expect(mid.remainingPlays).toBe(2);

    // C también tiene traje: la redirección abre una nueva ventana (defensas encadenadas).
    const reacting = ok(play(mid, 'A', atk, { targetPlayerId: 'C', targetSlotId: 'c-red' }));
    expect(reacting.pendingReaction).toMatchObject({ defenderIds: ['C'], excludedPlayerIds: ['B'] });
    expect(reacting.turnSubPhase).toBe('OVERTIME');
    const next = ok(react(reacting, 'C', false));
    expect(next.pendingReaction).toBeUndefined();
    expect(next.turnSubPhase).toBe('OVERTIME');
    expect(next.remainingPlays).toBe(1);
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(slotOf(next, 'C', 'c-red')?.status).toBe('INFECTED');
  });

  it('timeout en MUST_REDIRECT: redirige al primer objetivo válido y retoma OVERTIME', () => {
    const { s, atk } = overtimeState();
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    const next = ok(autoPass(mid, ctx));
    expect(slotOf(next, 'C', 'c-red')?.status).toBe('INFECTED');
    expect(slotOf(next, 'B', 'b-red')?.status).toBe('HEALTHY');
    expect(next.turnSubPhase).toBe('OVERTIME');
    expect(next.remainingPlays).toBe(1);
  });

  it('timeout en MUST_REDIRECT sin objetivos válidos descarta la carta y continúa', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', body: [slot('b-red', 'RED')] },
    ]);
    s.turnSubPhase = 'MUST_REDIRECT';
    s.pendingRedirect = { card: atk, excludedPlayerIds: ['B'], isRedirected: true };
    const next = ok(autoPass(s, ctx));
    expect(discardIds(next)).toEqual(['atk']);
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.pendingRedirect).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
    expect(player(next, 'A').hand).toHaveLength(3);
  });

  it('timeout en MUST_REDIRECT fuera de OVERTIME cierra el turno normalmente', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, hitB)), 'B', true));
    const next = ok(autoPass(mid, ctx));
    expect(slotOf(next, 'A', 'a-red')?.status).toBe('INFECTED'); // autoinfección determinista
    expect(next.turnSubPhase).toBeUndefined();
    expect(next.turnState.currentPlayerId).toBe('B');
  });
});

// ---------------------------------------------------------------------------
// HAZMAT_SUIT contra LATEX_GLOVE
// ---------------------------------------------------------------------------

describe('HAZMAT_SUIT contra LATEX_GLOVE', () => {
  const setup = () => {
    const lg = treat('LATEX_GLOVE', 'lg');
    const s = mkState([
      { id: 'A', hand: [lg, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), organ('RED', 'b2'), organ('GREEN', 'b3')] },
      { id: 'C', hand: filler(3) },
    ]);
    return { s, lg };
  };

  it('solo los rivales con traje son defensores', () => {
    const { s, lg } = setup();
    const pending = ok(play(s, 'A', lg));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B']);
    expect(handIds(pending, 'C')).toHaveLength(3); // todavía no se descarta nada
  });

  it('quien usa el traje conserva sus otras 2 cartas; el rival sin traje queda con mano vacía', () => {
    const { s, lg } = setup();
    const drawBefore = s.decks.drawPile.length;
    const next = ok(react(ok(play(s, 'A', lg)), 'B', true));

    expect(handIds(next, 'B')).toEqual(['b2', 'b3']);
    expect(player(next, 'C').hand).toEqual([]);
    expect(discardIds(next)).toContain('hz-b');
    expect(discardIds(next)).toContain('lg');
    expect(discardIds(next)).toHaveLength(2 + 3); // traje + guante + mano de C
    expect(next.decks.drawPile).toHaveLength(drawBefore - 1); // solo repone el atacante
    expect(next.turnState.currentPlayerId).toBe('B'); // el turno del atacante concluye
    expect(next.turnSubPhase).toBeUndefined();
  });

  it('si el defensor no usa el traje descarta toda su mano como el resto', () => {
    const { s, lg } = setup();
    const bHand = handIds(s, 'B');
    const next = ok(react(ok(play(s, 'A', lg)), 'B', false));
    expect(discardIds(next)).toEqual(expect.arrayContaining(bHand)); // incluida su mano
    // B y C (mano vacía) reciben 3 cartas y pierden su turno por el efecto diferido del guante.
    expect(next.turnState.currentPlayerId).toBe('A');
    expect(player(next, 'B').hand).toHaveLength(3);
    expect(player(next, 'C').hand).toHaveLength(3);
    expect(next.lastActionLog?.actionType).toBe('LATEX_GLOVE_SKIP');
  });

  it('con varios defensores espera a todos: el que usa el traje conserva mano, el que no la pierde', () => {
    const lg = treat('LATEX_GLOVE', 'lg');
    const s = mkState([
      { id: 'A', hand: [lg, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), organ('RED', 'b2'), organ('GREEN', 'b3')] },
      { id: 'C', hand: [hazmat('hz-c'), organ('BLUE', 'c2'), organ('YELLOW', 'c3')] },
    ]);
    const pending = ok(play(s, 'A', lg));
    expect(pending.pendingReaction?.defenderIds).toEqual(['B', 'C']);
    const afterB = ok(react(pending, 'B', true));
    expect(afterB.pendingReaction).toBeDefined();
    const done = ok(react(afterB, 'C', false));
    expect(handIds(done, 'B')).toEqual(['b2', 'b3']);
    expect(player(done, 'C').hand).toEqual([]);
    expect(discardIds(done)).toEqual(expect.arrayContaining(['hz-b', 'c2', 'c3', 'hz-c']));
  });

  it('la expiración equivale a useHazmat: false para todos los pendientes', () => {
    const { s, lg } = setup();
    const rivalHands = [...handIds(s, 'B'), ...handIds(s, 'C')];
    const next = ok(expireReaction(ok(play(s, 'A', lg)), ctx));
    expect(next.pendingReaction).toBeUndefined();
    expect(discardIds(next)).toEqual(expect.arrayContaining(rivalHands));
  });
});

// ---------------------------------------------------------------------------
// Sanitizer: privacidad de pendingReaction
// ---------------------------------------------------------------------------

describe('Sanitizer de pendingReaction y pendingRedirect', () => {
  const pendingTriple = () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: filler(3) },
    ]);
    return ok(play(s, 'A', atk, { targetPlayerId: 'B', targetSlotId: 'b-red' }));
  };

  it('el defensor recibe el detalle para reaccionar', () => {
    const dto = buildClientState(pendingTriple(), 'B', NOW);
    expect(dto.pendingReaction).toMatchObject({
      canReact: true,
      attackerId: 'A',
      defenderIds: ['B'],
      expiresAt: NOW + HAZMAT_REACTION_TIMEOUT_MS,
      target: { targetPlayerId: 'B', targetSlotId: 'b-red' },
    });
    expect(dto.pendingReaction?.attackCard.id).toBe('atk');
  });

  it('atacante y espectadores reciben una vista resumida sin defenderIds', () => {
    const state = pendingTriple();
    for (const viewer of ['A', 'C']) {
      const dto = buildClientState(state, viewer, NOW);
      expect(dto.pendingReaction).toEqual({
        canReact: false,
        attackerId: 'A',
        attackCard: expect.objectContaining({ id: 'atk' }),
        expiresAt: NOW + HAZMAT_REACTION_TIMEOUT_MS,
        isRedirected: false,
      });
      expect(JSON.stringify(dto)).not.toContain('defenderIds');
      expect(JSON.stringify(dto)).not.toContain('hz-b');
    }
  });

  it('un defensor que ya respondió pasa a la vista resumida', () => {
    const s = mkState([
      { id: 'A' },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
      { id: 'C', hand: [hazmat('hz-c'), ...filler(2)], body: [slot('c-red', 'RED')] },
    ]);
    // Dos defensores solo ocurren con TRANSPLANT/CONTAGION/LATEX: usamos LATEX_GLOVE.
    const lg = treat('LATEX_GLOVE', 'lg');
    s.players[0]!.hand = [lg, ...filler(2)];
    const two = ok(play(s, 'A', lg));
    expect(two.pendingReaction?.defenderIds).toEqual(['B', 'C']);
    const afterB = ok(react(two, 'B', false));
    expect(buildClientState(afterB, 'B', NOW).pendingReaction?.canReact).toBe(false);
    expect(buildClientState(afterB, 'C', NOW).pendingReaction?.canReact).toBe(true);
  });

  it('el reloj del turno queda congelado durante la reacción', () => {
    const state = pendingTriple();
    const early = buildClientState(state, 'A', NOW).turnState.turnRemainingSeconds;
    const late = buildClientState(state, 'A', NOW + 10_000).turnState.turnRemainingSeconds;
    expect(early).toBe(45);
    expect(late).toBe(45);
  });

  it('pendingRedirect es público para todos los jugadores', () => {
    const atk = virus('RED', 'atk');
    const s = mkState([
      { id: 'A', hand: [atk, ...filler(2)], body: [slot('a-red', 'RED')] },
      { id: 'B', hand: [hazmat('hz-b'), ...filler(2)], body: [slot('b-red', 'RED')] },
    ]);
    const mid = ok(react(ok(play(s, 'A', atk, { targetPlayerId: 'B', targetSlotId: 'b-red' })), 'B', true));
    for (const viewer of ['A', 'B']) {
      const dto = buildClientState(mid, viewer, NOW);
      expect(dto.turnSubPhase).toBe('MUST_REDIRECT');
      expect(dto.pendingRedirect).toMatchObject({ excludedPlayerIds: ['B'], isRedirected: true });
      expect(dto.pendingReaction).toBeUndefined();
    }
  });
});

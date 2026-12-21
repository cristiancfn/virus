import type {
  ActionLog,
  Card,
  ExpansionId,
  GameActionPayload,
  GameState,
  PendingReaction,
  PlayCardTarget,
  ServerPlayer,
} from '@virus/shared';
import {
  DEFAULT_CONFIG,
  DOUBLE_DECK_MIN_PLAYERS,
  MAX_PLAYERS,
  HAND_SIZE,
  HAZMAT_REACTION_TIMEOUT_MS,
  LATEX_GLOVE_REFILL,
} from '@virus/shared';
import { createShuffledDeck, defaultContext, drawCards } from './deck';
import type { EngineContext } from './deck';
import { applyDiscard, applyPlayCard, cloneState, drawForPlayer, refillHand } from './mutators';
import {
  enumerateRedirectTargets,
  findHazmatDefenders,
  hasLegalPlay,
  isGlobalEffect,
  isHazmat,
} from './reactions';
import { countHealthyOrgans, findPlayer, hasTrickOrTreat, validateAction } from './validators';
import type { EngineError } from './validators';

export type ActionResult =
  | { ok: true; state: GameState }
  | { ok: false; error: EngineError };

export interface NewPlayerInput {
  playerId: string;
  sessionToken: string;
  socketId: string | null;
  nickname: string;
  isHost: boolean;
  isConnected?: boolean;
}

// ---------------------------------------------------------------------------
// Orden de turno inicial y rotación en revanchas (SPEC §6)
// ---------------------------------------------------------------------------

/**
 * Ordena a los jugadores para una partida nueva; el primero recibe el primer turno.
 * - Primera partida (`previousTurnOrder` vacío o ausente): el Host queda en `[0]` y el
 *   resto conserva su orden relativo.
 * - Revancha: toma el `turnOrder` anterior, conserva solo los jugadores conectados y rota
 *   una posición (`[...active.slice(1), active[0]]`). Los conectados que no figuraban en
 *   el orden anterior se añaden al final.
 * Pura: no muta sus argumentos.
 */
export function orderPlayersForNewGame<
  T extends { playerId: string; isHost: boolean; isConnected: boolean },
>(players: readonly T[], previousTurnOrder: readonly string[] = []): T[] {
  const connected = players.filter((p) => p.isConnected);
  const byId = new Map(connected.map((p) => [p.playerId, p]));

  const hostFirst = (): T[] => {
    const host = connected.find((p) => p.isHost);
    return host ? [host, ...connected.filter((p) => p !== host)] : [...connected];
  };

  const activeOrder = previousTurnOrder.filter((id) => byId.has(id));
  if (activeOrder.length === 0) return hostFirst();

  const rotated = [...activeOrder.slice(1), activeOrder[0] as string];
  const known = new Set(rotated);
  const orderedIds = [...rotated, ...connected.map((p) => p.playerId).filter((id) => !known.has(id))];
  return orderedIds.map((id) => byId.get(id) as T);
}

// ---------------------------------------------------------------------------
// Inicio de partida
// ---------------------------------------------------------------------------

/**
 * Crea una partida IN_PROGRESS: baraja el mazo, reparte 3 cartas a cada jugador
 * y cede el primer turno al primer jugador de `players` (el orden lo decide quien llama).
 */
export function createInitialGameState(
  roomId: string,
  players: readonly NewPlayerInput[],
  ctx: EngineContext = defaultContext,
  options: {
    turnTimeoutSeconds?: number;
    expansions?: ExpansionId[];
    maxPlayers?: number;
    deckMultiplier?: 1 | 2;
  } = {},
): GameState {
  if (players.length < DEFAULT_CONFIG.minPlayers || players.length > MAX_PLAYERS) {
    throw new Error(`Se requieren entre ${DEFAULT_CONFIG.minPlayers} y ${MAX_PLAYERS} jugadores.`);
  }

  const expansions = [...new Set(options.expansions ?? [])];
  const deckMultiplier: 1 | 2 =
    options.deckMultiplier ?? (players.length >= DOUBLE_DECK_MIN_PLAYERS ? 2 : 1);
  let decks: GameState['decks'] = {
    drawPile: createShuffledDeck(ctx.rng, expansions, deckMultiplier),
    discardPile: [],
    quarantinePile: [],
  };
  const serverPlayers: ServerPlayer[] = players.map((p) => {
    const drawn = drawCards(decks, HAND_SIZE, ctx.rng);
    decks = drawn.decks;
    return {
      playerId: p.playerId,
      sessionToken: p.sessionToken,
      socketId: p.socketId,
      nickname: p.nickname,
      isHost: p.isHost,
      isConnected: p.isConnected ?? true,
      hand: drawn.cards,
      body: [],
      trickOrTreatCard: null,
    };
  });

  const now = ctx.now();
  const first = serverPlayers[0] as ServerPlayer;
  return {
    roomId,
    status: 'IN_PROGRESS',
    lastActivityTimestamp: now,
    config: {
      ...DEFAULT_CONFIG,
      maxPlayers: Math.max(options.maxPlayers ?? DEFAULT_CONFIG.maxPlayers, players.length),
      deckMultiplier,
      turnTimeoutSeconds: options.turnTimeoutSeconds ?? DEFAULT_CONFIG.turnTimeoutSeconds,
      expansions,
    },
    turnState: {
      currentPlayerId: first.playerId,
      turnOrder: serverPlayers.map((p) => p.playerId),
      direction: 1,
      turnNumber: 1,
      turnStartedAt: now,
    },
    decks,
    players: serverPlayers,
    winnerId: null,
    lastActionLog: null,
  };
}

// ---------------------------------------------------------------------------
// Victoria y avance de turno
// ---------------------------------------------------------------------------

/**
 * Paso 5. Devuelve el id del ganador (>= organsToWin órganos no infectados) o null.
 * Si varios cumplen a la vez (p. ej. tras un Error Médico o un Cambio de Cuerpos), se evalúa
 * en orden de turno empezando por el jugador activo. Un jugador con `trickOrTreatCard` no
 * puede ganar (SPEC §8.5.1).
 */
export function findWinner(state: GameState): string | null {
  const { turnOrder, currentPlayerId } = state.turnState;
  const start = Math.max(0, turnOrder.indexOf(currentPlayerId));
  const orderedIds = turnOrder.map((_, i) => turnOrder[(start + i) % turnOrder.length] as string);
  const ordered = [
    ...orderedIds
      .map((id) => state.players.find((p) => p.playerId === id))
      .filter((p): p is ServerPlayer => !!p),
    ...state.players.filter((p) => !turnOrder.includes(p.playerId)),
  ];
  const winner = ordered.find(
    (p) => !hasTrickOrTreat(p) && countHealthyOrgans(p) >= state.config.organsToWin,
  );
  return winner ? winner.playerId : null;
}

/**
 * Paso 6. Avanza al siguiente jugador; si tiene la mano vacía (efecto diferido del
 * Guante de Látex) le reparte 3 cartas, registra LATEX_GLOVE_SKIP y salta al siguiente.
 */
export function advanceTurn(state: GameState, ctx: EngineContext = defaultContext): GameState {
  let next = cloneState(state);
  const order = next.turnState.turnOrder;
  const now = ctx.now();

  // Las sub-fases y ventanas de reacción pertenecen al turno que termina.
  delete next.turnSubPhase;
  delete next.remainingPlays;
  delete next.pendingReaction;
  delete next.pendingRedirect;
  delete next.resumeSubPhase;
  delete next.apparitionCardId;

  for (let i = 0; i < order.length; i++) {
    const idx = order.indexOf(next.turnState.currentPlayerId);
    const nextId = order[(idx + 1) % order.length] as string;
    next.turnState.currentPlayerId = nextId;
    next.turnState.turnNumber += 1;
    next.turnState.turnStartedAt = now;

    const player = next.players.find((p) => p.playerId === nextId) as ServerPlayer;
    if (player.hand.length > 0) break;

    next = drawForPlayer(next, nextId, LATEX_GLOVE_REFILL, ctx.rng);
    next.lastActionLog = {
      actorId: nextId,
      actionType: 'LATEX_GLOVE_SKIP',
      timestamp: new Date(now).toISOString(),
    };
  }
  return next;
}


// ---------------------------------------------------------------------------
// Pipeline transaccional (SPEC §5.3) y flujo de sub-fases (SPEC §7.5)
// ---------------------------------------------------------------------------

function collectTargets(target: PlayCardTarget): string[] | undefined {
  if (target === null) return undefined;
  if ('direction' in target) return undefined;
  if ('transfers' in target) return target.transfers.map((t) => t.toPlayerId);
  if ('firstPlayerId' in target) return [target.firstPlayerId, target.secondPlayerId];
  if ('sourcePlayerId' in target) return [target.sourcePlayerId, target.targetPlayerId];
  return [target.targetPlayerId];
}

function engineError(code: EngineError['code'], message: string): ActionResult {
  return { ok: false, error: { code, message } };
}

function requirePlayer(state: GameState, playerId: string): ServerPlayer {
  const player = findPlayer(state, playerId);
  if (!player) throw new Error(`Invariant: player ${playerId} not found`);
  return player;
}

function playLog(
  actorId: string,
  card: Card,
  target: PlayCardTarget,
  ctx: EngineContext,
): ActionLog {
  const targets = collectTargets(target);
  return {
    actorId,
    actionType: 'PLAY_CARD',
    cardPlayed: card.id,
    ...(targets ? { targets } : {}),
    timestamp: new Date(ctx.now()).toISOString(),
  };
}

/** Pasos 4-6: repone la mano hasta 3, verifica victoria y avanza el turno. */
function closeTurn(
  state: GameState,
  actorId: string,
  log: ActionLog,
  ctx: EngineContext,
): GameState {
  const next = refillHand(state, actorId, ctx.rng);
  next.lastActivityTimestamp = ctx.now();
  next.lastActionLog = log;

  const winnerId = findWinner(next);
  if (winnerId) {
    next.winnerId = winnerId;
    next.status = 'FINISHED';
    return next;
  }
  return advanceTurn(next, ctx);
}

/** Limpia la redirección y restaura la sub-fase que había antes de `MUST_REDIRECT`. */
function leaveRedirect(state: GameState): void {
  if (state.resumeSubPhase) state.turnSubPhase = state.resumeSubPhase;
  else delete state.turnSubPhase;
  delete state.resumeSubPhase;
  delete state.pendingRedirect;
}

/**
 * Cierre de una jugada ya aplicada al tablero (`PLAY_CARD`). `state.turnSubPhase` y
 * `state.remainingPlays` describen la fase vigente ANTES de la jugada.
 *
 * - `OVERTIME` (carta): activa/amplía la sub-fase `OVERTIME` (sin robar). Con mano vacía cierra.
 * - Dentro de `OVERTIME`: descuenta una jugada; sin jugadas o sin cartas cierra el turno.
 * - `SECOND_OPINION` (con efecto): abre `POST_SECOND_OPINION` si quedan cartas en mano.
 * - `APPARITION` (con efecto): abre `POST_APPARITION` si la carta recuperada tiene una jugada legal.
 * - Cualquier otra jugada (o `POST_SECOND_OPINION` / `POST_APPARITION`): repone a 3 y avanza el turno.
 * `effectApplied === false` indica una jugada anulada (sin efecto): se trata como jugada común.
 */
function concludePlay(
  state: GameState,
  actorId: string,
  card: Card,
  effectApplied: boolean,
  log: ActionLog,
  ctx: EngineContext,
): GameState {
  const next = cloneState(state);
  next.lastActivityTimestamp = ctx.now();
  next.lastActionLog = log;

  const actor = requirePlayer(next, actorId);
  const prevPhase = next.turnSubPhase;
  const prevRemaining = next.remainingPlays ?? 0;
  // `apparitionCardId` solo sobrevive si esta jugada (re)abre POST_APPARITION.
  const recoveredId =
    effectApplied && card.treatmentType === 'APPARITION' ? next.apparitionCardId : undefined;
  delete next.apparitionCardId;

  /** El turno sigue abierto: solo se comprueba la victoria inmediata. */
  const keepOpen = (
    phase: 'OVERTIME' | 'POST_SECOND_OPINION' | 'POST_APPARITION',
    remaining: number,
  ): GameState => {
    const winnerId = findWinner(next);
    if (winnerId) {
      next.winnerId = winnerId;
      next.status = 'FINISHED';
      return next;
    }
    next.turnSubPhase = phase;
    next.remainingPlays = remaining;
    if (phase === 'POST_APPARITION' && recoveredId) next.apparitionCardId = recoveredId;
    return next;
  };

  if (effectApplied && card.treatmentType === 'OVERTIME') {
    const cap = prevPhase === 'OVERTIME' ? prevRemaining + 2 : 2;
    const remaining = Math.min(cap, actor.hand.length);
    return remaining > 0 ? keepOpen('OVERTIME', remaining) : closeTurn(next, actorId, log, ctx);
  }

  if (prevPhase === 'OVERTIME') {
    const remaining = Math.min(prevRemaining - 1, actor.hand.length);
    return remaining > 0 ? keepOpen('OVERTIME', remaining) : closeTurn(next, actorId, log, ctx);
  }

  if (effectApplied && card.treatmentType === 'SECOND_OPINION' && prevPhase !== 'POST_SECOND_OPINION') {
    return actor.hand.length >= 1
      ? keepOpen('POST_SECOND_OPINION', 1)
      : closeTurn(next, actorId, log, ctx);
  }

  if (
    recoveredId &&
    (prevPhase === undefined || prevPhase === 'POST_APPARITION')
  ) {
    const recovered = actor.hand.find((c) => c.id === recoveredId);
    return recovered && hasLegalPlay(next, actorId, recovered)
      ? keepOpen('POST_APPARITION', 1)
      : closeTurn(next, actorId, log, ctx);
  }

  return closeTurn(next, actorId, log, ctx);
}

/** Pasos 3-6 de una jugada ya autorizada (sin ventana de reacción pendiente). */
function executePlay(
  state: GameState,
  actorId: string,
  card: Card,
  target: PlayCardTarget,
  ctx: EngineContext,
  options: { protectedPlayerIds?: readonly string[] } = {},
): GameState {
  const next = applyPlayCard(state, actorId, card.id, target, options);
  return concludePlay(next, actorId, card, true, playLog(actorId, card, target, ctx), ctx);
}

/** La carta atacante se descarta sin efecto (no hay objetivo válido tras el HAZMAT_SUIT). */
function annulPlay(
  state: GameState,
  actorId: string,
  card: Card,
  target: PlayCardTarget,
  ctx: EngineContext,
): GameState {
  const next = cloneState(state);
  const actor = requirePlayer(next, actorId);
  const idx = actor.hand.findIndex((c) => c.id === card.id);
  if (idx >= 0) actor.hand.splice(idx, 1);
  next.decks.discardPile.push(card);
  return concludePlay(next, actorId, card, false, playLog(actorId, card, target, ctx), ctx);
}

/** Abre la ventana de reacción: la carta atacante sale temporalmente de la mano del atacante. */
function openReaction(
  state: GameState,
  actorId: string,
  card: Card,
  target: PlayCardTarget,
  defenderIds: string[],
  ctx: EngineContext,
  excludedPlayerIds?: readonly string[],
): GameState {
  const next = cloneState(state);
  const actor = requirePlayer(next, actorId);
  const idx = actor.hand.findIndex((c) => c.id === card.id);
  if (idx >= 0) actor.hand.splice(idx, 1);

  const now = ctx.now();
  next.lastActivityTimestamp = now;
  next.pendingReaction = {
    attackerId: actorId,
    defenderIds,
    attackCard: card,
    target,
    expiresAt: now + (ctx.reactionTimeoutMs ?? HAZMAT_REACTION_TIMEOUT_MS),
    isRedirected: excludedPlayerIds !== undefined,
    ...(excludedPlayerIds ? { excludedPlayerIds: [...excludedPlayerIds] } : {}),
    openedAt: now,
    responses: {},
  };
  return next;
}

/**
 * Procesa una acción de juego completa. Pura: nunca muta `state`; si la acción es
 * inválida devuelve el error y el estado original queda intacto.
 *
 * Una jugada que afecta a rivales con `HAZMAT_SUIT` no se ejecuta: devuelve un estado con
 * `pendingReaction` (el turno queda en pausa hasta `processReaction` / `expireReaction`).
 */
export function processAction(
  state: GameState,
  action: GameActionPayload,
  ctx: EngineContext = defaultContext,
): ActionResult {
  // Pasos 1-2: turno, propiedad y reglas de dominio.
  const validation = validateAction(state, action);
  if (!validation.ok) return { ok: false, error: validation.error };

  const actorId = action.playerId;
  const timestamp = new Date(ctx.now()).toISOString();

  // Paso 3-6 según la acción.
  if (action.actionType === 'DISCARD') {
    const next = applyDiscard(state, actorId, action.payload.cardIds);
    return {
      ok: true,
      state: closeTurn(next, actorId, { actorId, actionType: 'DISCARD', timestamp }, ctx),
    };
  }

  if (action.actionType === 'END_TURN') {
    // SPEC §7.5: cierra SECOND_OPINION / OVERTIME; luego roba hasta 3 y termina el turno.
    return {
      ok: true,
      state: closeTurn(cloneState(state), actorId, { actorId, actionType: 'END_TURN', timestamp }, ctx),
    };
  }

  const { cardId, target } = action.payload;
  const card = requirePlayer(state, actorId).hand.find((c) => c.id === cardId) as Card;

  // Defensas encadenadas (SPEC §7.5.4): una jugada redirigida también puede abrir ventana de
  // reacción si el nuevo objetivo incluye a otro rival con HAZMAT_SUIT. El atacante nunca es
  // defensor (findHazmatDefenders solo considera rivales), y los excluidos se acumulan.
  if (state.turnSubPhase === 'MUST_REDIRECT') {
    const excluded = [...(state.pendingRedirect?.excludedPlayerIds ?? [])];
    const base = cloneState(state);
    leaveRedirect(base);
    const redirectDefenders = findHazmatDefenders(base, actorId, card, target);
    if (redirectDefenders.length > 0) {
      return {
        ok: true,
        state: openReaction(base, actorId, card, target, redirectDefenders, ctx, excluded),
      };
    }
    return { ok: true, state: executePlay(base, actorId, card, target, ctx) };
  }

  const defenderIds = findHazmatDefenders(state, actorId, card, target);
  if (defenderIds.length > 0) {
    return { ok: true, state: openReaction(state, actorId, card, target, defenderIds, ctx) };
  }
  return { ok: true, state: executePlay(state, actorId, card, target, ctx) };
}

// ---------------------------------------------------------------------------
// Sistema reactivo de HAZMAT_SUIT (SPEC §7.5.4)
// ---------------------------------------------------------------------------

/**
 * Resuelve la ventana de reacción ya completa (todos respondieron o venció el plazo):
 * - Cada defensor que usó el traje lo descarta SIN robar carta.
 * - Sin bloqueos: se ejecuta la jugada original.
 * - `LATEX_GLOVE`: los defensores que usaron el traje conservan el resto de su mano.
 * - Jugada dirigida bloqueada: sin otro objetivo válido se anula; si lo hay, `MUST_REDIRECT`.
 * El tiempo que duró la pausa se devuelve al turno.
 */
function resolvePendingReaction(state: GameState, ctx: EngineContext): GameState {
  const pending = state.pendingReaction as PendingReaction;
  const next = cloneState(state);
  delete next.pendingReaction;
  next.turnState.turnStartedAt += Math.max(0, ctx.now() - pending.openedAt);

  const blockers: string[] = [];
  for (const defenderId of pending.defenderIds) {
    const response = pending.responses[defenderId];
    if (!response?.useHazmat) continue;
    const defender = findPlayer(next, defenderId);
    const idx =
      defender?.hand.findIndex(
        (c) => isHazmat(c) && (response.cardId === undefined || c.id === response.cardId),
      ) ?? -1;
    if (!defender || idx < 0) continue;
    const [suit] = defender.hand.splice(idx, 1) as [Card];
    next.decks.discardPile.push(suit);
    blockers.push(defenderId);
  }

  const { attackerId, attackCard, target } = pending;
  requirePlayer(next, attackerId).hand.push(attackCard);

  if (blockers.length === 0) return executePlay(next, attackerId, attackCard, target, ctx);
  if (isGlobalEffect(attackCard)) {
    // LATEX_GLOVE / BODY_SWAP: los defensores protegidos quedan fuera del efecto (sin redirección).
    return executePlay(next, attackerId, attackCard, target, ctx, { protectedPlayerIds: blockers });
  }

  // Acumula los excluidos de defensas previas con los nuevos bloqueos (sin duplicados).
  const excluded = [...new Set([...(pending.excludedPlayerIds ?? []), ...blockers])];
  const candidates = enumerateRedirectTargets(next, attackerId, attackCard, excluded);
  if (candidates.length === 0) return annulPlay(next, attackerId, attackCard, target, ctx);

  if (
    next.turnSubPhase === 'OVERTIME' ||
    next.turnSubPhase === 'POST_SECOND_OPINION' ||
    next.turnSubPhase === 'POST_APPARITION'
  ) {
    next.resumeSubPhase = next.turnSubPhase;
  }
  next.turnSubPhase = 'MUST_REDIRECT';
  next.pendingRedirect = { card: attackCard, excludedPlayerIds: excluded, isRedirected: true };
  next.lastActivityTimestamp = ctx.now();
  return next;
}

/** Registra la decisión de un defensor; si fue el último pendiente, resuelve la ventana. */
export function processReaction(
  state: GameState,
  playerId: string,
  payload: { useHazmat: boolean; cardId?: string },
  ctx: EngineContext = defaultContext,
): ActionResult {
  const pending = state.pendingReaction;
  if (state.status !== 'IN_PROGRESS' || !pending) {
    return engineError('NO_PENDING_REACTION', 'No hay ninguna reacción pendiente.');
  }
  const player = findPlayer(state, playerId);
  if (!player || !pending.defenderIds.includes(playerId)) {
    return engineError('NOT_A_DEFENDER', 'No puedes reaccionar a esta jugada.');
  }
  if (pending.responses[playerId]) {
    return engineError('ALREADY_RESPONDED', 'Ya respondiste a esta jugada.');
  }

  let usedCardId: string | undefined;
  if (payload.useHazmat) {
    const suit = payload.cardId
      ? player.hand.find((c) => c.id === payload.cardId)
      : player.hand.find(isHazmat);
    if (!suit || !isHazmat(suit)) {
      return engineError('INVALID_REACTION', 'Debes indicar un Traje de Protección que tengas en la mano.');
    }
    usedCardId = suit.id;
  }

  const next = cloneState(state);
  (next.pendingReaction as PendingReaction).responses[playerId] = {
    useHazmat: payload.useHazmat,
    ...(usedCardId ? { cardId: usedCardId } : {}),
  };
  const nextPending = next.pendingReaction as PendingReaction;
  const everyoneResponded = nextPending.defenderIds.every((id) => nextPending.responses[id]);
  return { ok: true, state: everyoneResponded ? resolvePendingReaction(next, ctx) : next };
}

/** Vence el plazo de 12 s: los defensores pendientes cuentan como `useHazmat: false`. */
export function expireReaction(state: GameState, ctx: EngineContext = defaultContext): ActionResult {
  if (state.status !== 'IN_PROGRESS' || !state.pendingReaction) {
    return engineError('NO_PENDING_REACTION', 'No hay ninguna reacción pendiente.');
  }
  const next = cloneState(state);
  const pending = next.pendingReaction as PendingReaction;
  for (const id of pending.defenderIds) {
    if (!pending.responses[id]) pending.responses[id] = { useHazmat: false };
  }
  return { ok: true, state: resolvePendingReaction(next, ctx) };
}

// ---------------------------------------------------------------------------
// Temporizador de turno
// ---------------------------------------------------------------------------

/**
 * `MUST_REDIRECT` expirado: elige el primer objetivo válido determinista (o descarta la carta
 * si ya no hubiera) para destrabar la partida, y continúa el turno.
 */
function autoRedirect(state: GameState, ctx: EngineContext): GameState {
  const actorId = state.turnState.currentPlayerId;
  const redirect = state.pendingRedirect;
  const base = cloneState(state);
  leaveRedirect(base);

  const card = requirePlayer(base, actorId).hand.find((c) => c.id === redirect?.card.id);
  if (!redirect || !card) {
    const log: ActionLog = { actorId, actionType: 'AUTO_PASS', timestamp: new Date(ctx.now()).toISOString() };
    return closeTurn(base, actorId, log, ctx);
  }
  const [first] = enumerateRedirectTargets(base, actorId, card, redirect.excludedPlayerIds);
  return first
    ? executePlay(base, actorId, card, first, ctx)
    : annulPlay(base, actorId, card, null, ctx);
}

/**
 * Auto-Pass por timeout (SPEC §6) y `game:force_skip`:
 * - `MUST_REDIRECT`: redirige automáticamente al primer objetivo válido (o descarta la carta).
 * - `POST_SECOND_OPINION` / `OVERTIME` / `POST_APPARITION`: cierra el turno reponiendo a 3 (equivale a `END_TURN`).
 * - Turno normal: descarta hand[0], roba hasta 3 y avanza el turno.
 */
export function autoPass(state: GameState, ctx: EngineContext = defaultContext): ActionResult {
  if (state.status !== 'IN_PROGRESS') {
    return engineError('GAME_NOT_IN_PROGRESS', 'La partida no está en curso.');
  }
  if (state.pendingReaction) {
    return engineError('REACTION_PENDING', 'Hay una reacción pendiente: espera su resolución.');
  }
  const actorId = state.turnState.currentPlayerId;
  const now = ctx.now();
  const timestamp = new Date(now).toISOString();

  if (state.turnSubPhase === 'MUST_REDIRECT') return { ok: true, state: autoRedirect(state, ctx) };
  if (
    state.turnSubPhase === 'POST_SECOND_OPINION' ||
    state.turnSubPhase === 'OVERTIME' ||
    state.turnSubPhase === 'POST_APPARITION'
  ) {
    const log: ActionLog = { actorId, actionType: 'AUTO_PASS', timestamp };
    return { ok: true, state: closeTurn(cloneState(state), actorId, log, ctx) };
  }

  const actor = state.players.find((p) => p.playerId === actorId);
  const first = actor?.hand[0];

  let next = first ? applyDiscard(state, actorId, [first.id]) : cloneState(state);
  next = refillHand(next, actorId, ctx.rng);
  next.lastActivityTimestamp = now;
  next.lastActionLog = {
    actorId,
    actionType: 'AUTO_PASS',
    ...(first ? { cardPlayed: first.id } : {}),
    timestamp,
  };
  return { ok: true, state: advanceTurn(next, ctx) };
}

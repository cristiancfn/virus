import type {
  ClientGameStateDTO,
  ClientPendingReaction,
  GameState,
  PublicOpponentDTO,
} from '@virus/shared';

/**
 * Segundos restantes del turno actual (SPEC §3.3). Solo tiene sentido con la partida
 * en curso; en cualquier otro estado devuelve 0.
 */
export function computeTurnRemainingSeconds(state: GameState, now: number): number {
  if (state.status !== 'IN_PROGRESS') return 0;
  // Con una ventana de reacción abierta el reloj del turno está en pausa (SPEC §7.5.4).
  const effectiveNow = state.pendingReaction ? Math.min(now, state.pendingReaction.openedAt) : now;
  const deadline = state.turnState.turnStartedAt + state.config.turnTimeoutSeconds * 1000;
  return Math.max(0, Math.ceil((deadline - effectiveNow) / 1000));
}

/**
 * Vista de pendingReaction por espectador (SPEC §7.5.4): solo un defensor que aún no respondió
 * recibe el detalle para reaccionar; el resto ve un resumen sin defenderIds para no delatar
 * quién tiene HAZMAT_SUIT en mano.
 */
export function buildPendingReactionView(
  state: GameState,
  viewerPlayerId: string,
): ClientPendingReaction | undefined {
  const pending = state.pendingReaction;
  if (!pending) return undefined;

  const canReact =
    pending.defenderIds.includes(viewerPlayerId) && !pending.responses[viewerPlayerId];
  if (canReact) {
    return {
      attackerId: pending.attackerId,
      attackCard: structuredClone(pending.attackCard),
      target: structuredClone(pending.target),
      expiresAt: pending.expiresAt,
      isRedirected: pending.isRedirected,
      canReact: true,
      defenderIds: [viewerPlayerId],
    };
  }
  return {
    attackerId: pending.attackerId,
    attackCard: structuredClone(pending.attackCard),
    expiresAt: pending.expiresAt,
    isRedirected: pending.isRedirected,
    canReact: false,
  };
}

/**
 * Transforma el `GameState` interno en el DTO que puede ver `viewerPlayerId` (anti-cheat).
 *
 * - Oculta `drawPile` (solo expone su tamaño) y la mano de los rivales (solo `handCount`).
 * - Nunca copia `sessionToken` ni `socketId` (campos privados de `ServerPlayer`).
 * - Los datos mutables se clonan para que el DTO no comparta referencias con el estado interno.
 *
 * @throws Error si `viewerPlayerId` no pertenece a la partida.
 */
export function buildClientState(
  gameState: GameState,
  viewerPlayerId: string,
  now: number = Date.now(),
): ClientGameStateDTO {
  const viewer = gameState.players.find((p) => p.playerId === viewerPlayerId);
  if (!viewer) {
    throw new Error(`buildClientState: player ${viewerPlayerId} is not part of room ${gameState.roomId}`);
  }

  const opponents: PublicOpponentDTO[] = gameState.players
    .filter((p) => p.playerId !== viewerPlayerId)
    .map((p) => ({
      playerId: p.playerId,
      nickname: p.nickname,
      isHost: p.isHost,
      isConnected: p.isConnected,
      handCount: p.hand.length,
      body: structuredClone(p.body),
      trickOrTreatCard: p.trickOrTreatCard ? structuredClone(p.trickOrTreatCard) : null,
    }));

  const { discardPile, drawPile } = gameState.decks;
  const topDiscard = discardPile[discardPile.length - 1];

  return {
    roomId: gameState.roomId,
    status: gameState.status,
    config: {
      turnTimeoutSeconds: gameState.config.turnTimeoutSeconds,
      expansions: [...gameState.config.expansions],
      maxPlayers: gameState.config.maxPlayers,
      deckMultiplier: gameState.config.deckMultiplier,
    },
    turnState: {
      currentPlayerId: gameState.turnState.currentPlayerId,
      isMyTurn:
        gameState.status === 'IN_PROGRESS' &&
        gameState.turnState.currentPlayerId === viewerPlayerId,
      turnOrder: [...gameState.turnState.turnOrder],
      turnRemainingSeconds: computeTurnRemainingSeconds(gameState, now),
      turnNumber: gameState.turnState.turnNumber,
    },
    decks: {
      drawPileCount: drawPile.length,
      discardPileCount: discardPile.length,
      topDiscardCard: topDiscard ? structuredClone(topDiscard) : null,
      quarantinePile: structuredClone(gameState.decks.quarantinePile),
    },
    me: {
      playerId: viewer.playerId,
      nickname: viewer.nickname,
      isHost: viewer.isHost,
      hand: structuredClone(viewer.hand),
      body: structuredClone(viewer.body),
      trickOrTreatCard: viewer.trickOrTreatCard ? structuredClone(viewer.trickOrTreatCard) : null,
    },
    opponents,
    winnerId: gameState.winnerId,
    lastActionLog: gameState.lastActionLog ? structuredClone(gameState.lastActionLog) : null,
    ...(gameState.turnSubPhase ? { turnSubPhase: gameState.turnSubPhase } : {}),
    ...(gameState.remainingPlays !== undefined ? { remainingPlays: gameState.remainingPlays } : {}),
    ...(gameState.pendingReaction
      ? { pendingReaction: buildPendingReactionView(gameState, viewerPlayerId) }
      : {}),
    ...(gameState.pendingRedirect ? { pendingRedirect: structuredClone(gameState.pendingRedirect) } : {}),
    ...(gameState.apparitionCardId ? { apparitionCardId: gameState.apparitionCardId } : {}),
  };
}

export type ExpansionId = 'VIRUS_2' | 'HALLOWEEN';
export type CardVariant = 'NORMAL' | 'EVOLVED' | 'EXPERIMENTAL' | 'BIONIC' | 'MUTANT';
export type CardType = 'ORGAN' | 'VIRUS' | 'MEDICINE' | 'TREATMENT';
export type CardColor =
  | 'RED'
  | 'GREEN'
  | 'BLUE'
  | 'YELLOW'
  | 'MULTICOLOR'
  | 'BIONIC'
  | 'ORANGE'
  | 'NONE';
export type TreatmentType =
  | 'TRANSPLANT'
  | 'ORGAN_THIEF'
  | 'CONTAGION'
  | 'LATEX_GLOVE'
  | 'MEDICAL_ERROR'
  | 'HAZMAT_SUIT'
  | 'SECOND_OPINION'
  | 'OVERTIME'
  | 'QUARANTINE'
  | 'TRICK_OR_TREAT'
  | 'ALIEN_TRANSPLANT'
  | 'FAILED_EXPERIMENT'
  | 'BODY_SWAP'
  | 'APPARITION'
  | 'COLOR_THIEF';
export type OrganStatus = 'HEALTHY' | 'INFECTED' | 'VACCINATED' | 'IMMUNIZED';
export type RoomStatus = 'WAITING' | 'IN_PROGRESS' | 'FINISHED' | 'ABANDONED';

export interface Card {
  id: string;
  type: CardType;
  color: CardColor;
  variant: CardVariant; // 'NORMAL' en las 68 cartas base
  treatmentType: TreatmentType | null;
  name: string;
}

export interface OrganSlot {
  slotId: string;
  organCard: Card; // Debe ser type === 'ORGAN'
  modifiers: Card[]; // Arreglo real de cartas VIRUS o MEDICINE apiladas
  status: OrganStatus; // Calculado dinámicamente según modifiers
}

// ---------- Estado interno del servidor ----------

export interface ServerPlayer {
  playerId: string;
  sessionToken: string; // PRIVADO: nunca se envía a otros jugadores
  socketId: string | null;
  nickname: string;
  isHost: boolean;
  isConnected: boolean;
  hand: Card[];
  body: OrganSlot[];
  /** HALLOWEEN (SPEC §8.5.1): carta `TRICK_OR_TREAT` puesta sobre el cuerpo; bloquea la victoria. */
  trickOrTreatCard: Card | null;
}

export interface ActionLog {
  actorId: string;
  actionType: 'PLAY_CARD' | 'DISCARD' | 'AUTO_PASS' | 'LATEX_GLOVE_SKIP' | 'END_TURN';
  cardPlayed?: string;
  targets?: string[];
  timestamp: string;
}

/**
 * Sub-fase del turno activo (SPEC §7.5). Ausente (`undefined`) durante un turno normal.
 * - `POST_SECOND_OPINION`: tras `SECOND_OPINION`, se puede jugar opcionalmente 1 carta recibida o `END_TURN`.
 * - `OVERTIME`: `HORAS EXTRA`; ver `remainingPlays`. Se puede cerrar con `END_TURN`.
 * - `MUST_REDIRECT`: tras un `HAZMAT_SUIT`, el atacante debe elegir un nuevo objetivo válido.
 * - `POST_APPARITION`: tras `APPARITION` (SPEC §8.5.5), solo se puede jugar la carta recuperada
 *   (`apparitionCardId`) o `END_TURN`; prohibido `DISCARD`.
 */
export type TurnSubPhase =
  | 'POST_SECOND_OPINION'
  | 'OVERTIME'
  | 'MUST_REDIRECT'
  | 'POST_APPARITION';

/**
 * Ventana de reacción abierta cuando un rival afectado puede responder con `HAZMAT_SUIT`
 * (SPEC §7.5.4). La carta atacante sigue en la mano del atacante hasta resolverse.
 */
export interface PendingReaction {
  attackerId: string;
  /** Rivales afectados con al menos un HAZMAT_SUIT en mano que aún pueden responder. */
  defenderIds: string[];
  /** Carta de ataque jugada (información pública). */
  attackCard: Card;
  /** Objetivo con el que se jugó la carta. */
  target: PlayCardTarget;
  /** Instante (ms epoch) en que expira la ventana (12 s) y el ataque se ejecuta. */
  expiresAt: number;
  /** true si es una jugada redirigida: no puede responderse con otro HAZMAT_SUIT. */
  isRedirected: boolean;
  /**
   * Jugadores ya protegidos por HAZMAT_SUIT en defensas previas de la misma carta (solo en
   * jugadas redirigidas). Se acumulan con los nuevos bloqueos para impedir volver a ellos.
   */
  excludedPlayerIds?: string[];
  /** Instante (ms epoch) en que se abrió la ventana; sirve para devolver al turno el tiempo pausado. */
  openedAt: number;
  /**
   * Decisiones ya registradas, por `playerId` de defensor. La ventana se resuelve cuando todos los
   * defensores respondieron o vencen los 12 s (los pendientes cuentan como `useHazmat: false`).
   */
  responses: Record<string, { useHazmat: boolean; cardId?: string }>;
}

/**
 * Redirección obligatoria (`turnSubPhase === 'MUST_REDIRECT'`) tras un `HAZMAT_SUIT` (SPEC §7.5.4).
 * El atacante debe jugar `card` de nuevo contra un objetivo válido que no involucre a
 * `excludedPlayerIds`. La jugada resultante es `isRedirected`; un nuevo rival con `HAZMAT_SUIT`
 * puede volver a defenderse (acumulando `excludedPlayerIds`), pero nunca el atacante.
 */
export interface PendingRedirect {
  card: Card;
  excludedPlayerIds: string[];
  isRedirected: true;
}

/** Vista de `pendingReaction` para quien NO puede reaccionar (no revela quién tiene HAZMAT_SUIT). */
export interface PendingReactionSummaryDTO {
  attackerId: string;
  attackCard: Card;
  expiresAt: number;
  isRedirected: boolean;
  canReact: false;
}

/** Vista de `pendingReaction` para un defensor que aún no respondió. */
export interface PendingReactionDefenderDTO {
  attackerId: string;
  attackCard: Card;
  target: PlayCardTarget;
  expiresAt: number;
  isRedirected: boolean;
  canReact: true;
  /** Solo contiene al propio espectador: nunca se filtran los demás defensores. */
  defenderIds: string[];
}

export type ClientPendingReaction = PendingReactionSummaryDTO | PendingReactionDefenderDTO;

export interface GameState {
  roomId: string;
  status: RoomStatus;
  lastActivityTimestamp: number;
  config: {
    minPlayers: number;
    maxPlayers: number;
    organsToWin: number;
    turnTimeoutSeconds: number;
    expansions: ExpansionId[];
    /** 1 = mazo simple (2-6 jugadores), 2 = mazo doble (7-12 jugadores). SPEC §9.1. */
    deckMultiplier: 1 | 2;
  };
  turnState: {
    currentPlayerId: string;
    turnOrder: string[];
    direction: 1;
    turnNumber: number;
    turnStartedAt: number;
  };
  decks: {
    drawPile: Card[];
    discardPile: Card[];
    /** Virus retirados por QUARANTINE: fuera de juego hasta la siguiente partida. */
    quarantinePile: Card[];
  };
  players: ServerPlayer[];
  winnerId: string | null;
  lastActionLog: ActionLog | null;
  /** Sub-fase opcional del turno activo (SPEC §7.5). */
  turnSubPhase?: TurnSubPhase;
  /** Jugadas restantes durante `turnSubPhase === 'OVERTIME'`. */
  remainingPlays?: number;
  /** Ventana de reacción HAZMAT_SUIT en curso (SPEC §7.5.4). */
  pendingReaction?: PendingReaction;
  /** Redirección obligatoria en curso (`turnSubPhase === 'MUST_REDIRECT'`). */
  pendingRedirect?: PendingRedirect;
  /** INTERNO: sub-fase a restaurar tras resolver la redirección (OVERTIME / POST_SECOND_OPINION / POST_APPARITION). */
  resumeSubPhase?: 'POST_SECOND_OPINION' | 'OVERTIME' | 'POST_APPARITION';
  /** Id de la carta recuperada por `APPARITION` (`turnSubPhase === 'POST_APPARITION'`). */
  apparitionCardId?: string;
}

// ---------- Estado sanitizado para el cliente ----------

export interface PublicOpponentDTO {
  playerId: string;
  nickname: string;
  isHost: boolean;
  isConnected: boolean;
  handCount: number;
  body: OrganSlot[];
  trickOrTreatCard: Card | null;
}

export interface ClientGameStateDTO {
  roomId: string;
  status: RoomStatus;
  config: {
    turnTimeoutSeconds: number;
    expansions: ExpansionId[];
    maxPlayers: number;
    deckMultiplier: 1 | 2;
  };
  turnState: {
    currentPlayerId: string;
    isMyTurn: boolean;
    turnOrder: string[];
    turnRemainingSeconds: number;
    turnNumber: number;
  };
  decks: {
    drawPileCount: number;
    discardPileCount: number;
    topDiscardCard: Card | null;
    /** Zona de cuarentena: pública. */
    quarantinePile: Card[];
  };
  me: {
    playerId: string;
    nickname: string;
    isHost: boolean;
    hand: Card[];
    body: OrganSlot[];
    trickOrTreatCard: Card | null;
  };
  opponents: PublicOpponentDTO[];
  winnerId: string | null;
  lastActionLog: ActionLog | null;
  turnSubPhase?: TurnSubPhase;
  remainingPlays?: number;
  /** Vista filtrada por espectador: ver `ClientPendingReaction`. */
  pendingReaction?: ClientPendingReaction;
  pendingRedirect?: PendingRedirect;
  apparitionCardId?: string;
}

// ---------- Protocolo WebSocket ----------

export type ExperimentMode = 'VIRUS' | 'MEDICINE';
export type SwapDirection = 'CLOCKWISE' | 'COUNTER_CLOCKWISE';

export type PlayCardTarget =
  | null
  /** VIRUS, MEDICINE, ORGAN_THIEF, QUARANTINE, COLOR_THIEF, MUTANT y FAILED_EXPERIMENT (`experimentMode`). */
  | { targetPlayerId: string; targetSlotId: string; experimentMode?: ExperimentMode }
  /** ALIEN_TRANSPLANT (SPEC §8.5.2). */
  | { sourcePlayerId: string; sourceSlotId: string; targetPlayerId: string; targetSlotId: string }
  /** BODY_SWAP (SPEC §8.5.4). */
  | { direction: SwapDirection }
  | {
    firstPlayerId: string;
    firstSlotId: string;
    secondPlayerId: string;
    secondSlotId: string;
  }
  | {
    transfers: Array<{
      fromSlotId: string;
      toPlayerId: string;
      toSlotId: string;
    }>;
  }
  | { targetPlayerId: string };

export type GameActionPayload =
  | {
    roomId: string;
    playerId: string;
    actionType: 'DISCARD';
    payload: {
      cardIds: string[];
    };
  }
  | {
    roomId: string;
    playerId: string;
    actionType: 'PLAY_CARD';
    payload: {
      cardId: string;
      target: PlayCardTarget;
    };
  }
  | {
    /** Cierra `SECOND_OPINION` / `OVERTIME` (SPEC §7.5). */
    roomId: string;
    playerId: string;
    actionType: 'END_TURN';
    payload?: Record<string, never>;
  };

export interface GameReactionPayload {
  roomId: string;
  useHazmat: boolean;
  cardId?: string;
}

export interface RoomCreatePayload {
  nickname: string;
  turnTimeoutSeconds?: number;
  expansions?: ExpansionId[];
  /** Entero entre 2 y 12 (default 6). SPEC §9.1. */
  maxPlayers?: number;
}
export interface RoomJoinPayload {
  roomId: string;
  nickname: string;
}
export interface RoomLeavePayload {
  roomId: string;
}
export interface GameForceSkipPayload {
  roomId: string;
}
export interface RoomReconnectPayload {
  roomId: string;
  playerId: string;
  sessionToken: string;
}
export interface GameStartPayload {
  roomId: string;
}
export interface GameRematchPayload {
  roomId: string;
}

export interface RoomJoinedSuccessPayload {
  roomId: string;
  playerId: string;
  sessionToken: string;
}

export interface RoomUpdatedPayload {
  roomId: string;
  status: RoomStatus;
  config: {
    turnTimeoutSeconds: number;
    expansions: ExpansionId[];
    maxPlayers: number;
  };
  players: {
    playerId: string;
    nickname: string;
    isHost: boolean;
    isConnected: boolean;
  }[];
}

export interface GameActionErrorPayload {
  code: string;
  message: string;
}

export interface GameOverPayload {
  winnerId: string;
  winnerNickname: string;
  finalState: ClientGameStateDTO;
}

export interface ClientToServerEvents {
  'room:create': (payload: RoomCreatePayload) => void;
  'room:join': (payload: RoomJoinPayload) => void;
  'room:leave': (payload: { roomId: string }) => void;
  'room:reconnect': (payload: RoomReconnectPayload) => void;
  'game:start': (payload: GameStartPayload) => void;
  'game:action': (payload: GameActionPayload) => void;
  'game:reaction': (payload: { roomId: string; useHazmat: boolean; cardId?: string }) => void;
  'game:force_skip': (payload: { roomId: string }) => void;
  'game:rematch': (payload: GameRematchPayload) => void;
}

export interface ServerToClientEvents {
  'room:joined_success': (payload: RoomJoinedSuccessPayload) => void;
  'room:updated': (payload: RoomUpdatedPayload) => void;
  'game:state_sync': (payload: ClientGameStateDTO) => void;
  'game:action_error': (payload: GameActionErrorPayload) => void;
  'game:over': (payload: GameOverPayload) => void;
}

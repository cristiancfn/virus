import type { Card, GameState, OrganSlot, PlayCardTarget, ServerPlayer } from '@virus/shared';
import { HAND_SIZE } from '@virus/shared';
import { drawCards } from './deck';
import type { Rng } from './deck';
import {
  computeOrganStatus,
  findPlayer,
  findSlot,
  isAlienTransplantTarget,
  isContagionTarget,
  isDirectionTarget,
  isMutantCard,
  isPlayerTarget,
  isSlotTarget,
  isTransplantTarget,
} from './validators';

/**
 * Los mutadores asumen que la acción ya fue validada (validators.ts).
 * Son puros: clonan el estado de entrada y devuelven uno nuevo.
 * Si una invariante se rompe lanzan un Error (indica un bug, no jugada inválida).
 */

export function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function requirePlayer(state: GameState, playerId: string): ServerPlayer {
  const p = findPlayer(state, playerId);
  if (!p) throw new Error(`Invariant: player ${playerId} not found`);
  return p;
}

function requireSlot(player: ServerPlayer, slotId: string): OrganSlot {
  const s = findSlot(player, slotId);
  if (!s) throw new Error(`Invariant: slot ${slotId} not found for ${player.playerId}`);
  return s;
}

function takeFromHand(player: ServerPlayer, cardId: string): Card {
  const idx = player.hand.findIndex((c) => c.id === cardId);
  const card = player.hand[idx];
  if (idx === -1 || !card) throw new Error(`Invariant: card ${cardId} not in hand`);
  player.hand.splice(idx, 1);
  return card;
}

function badTarget(what: string): never {
  throw new Error(`Invariant: invalid target for ${what}`);
}

/**
 * TRICK_OR_TREAT (SPEC §8.5.1 / §9.3): si quien juega una carta que cura, vacuna o inmuniza lleva
 * `trickOrTreatCard` y el órgano pertenece a otro jugador, la carta se transfiere a ese jugador
 * únicamente si este no porta ya otra (mazo doble: nunca se sobrescribe ni se pierde ninguna carta).
 */
function transferTrickOrTreat(actor: ServerPlayer, owner: ServerPlayer): void {
  if (owner.playerId === actor.playerId || !actor.trickOrTreatCard) return;
  if (owner.trickOrTreatCard !== null) return;
  owner.trickOrTreatCard = actor.trickOrTreatCard;
  actor.trickOrTreatCard = null;
}

// ---------------------------------------------------------------------------
// Jugadas
// ---------------------------------------------------------------------------

/** Juega un ÓRGANO en el cuerpo propio. */
export function playOrgan(state: GameState, playerId: string, cardId: string): GameState {
  const next = cloneState(state);
  const player = requirePlayer(next, playerId);
  const card = takeFromHand(player, cardId);
  player.body.push({
    slotId: `slot-${card.id}`,
    organCard: card,
    modifiers: [],
    status: 'HEALTHY',
  });
  return next;
}

/**
 * MUTANT (SPEC §8.4): descarta un órgano propio con todos sus modificadores y el Órgano Mutante
 * ocupa su lugar en estado HEALTHY.
 */
export function playMutant(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target)) badTarget('MUTANT');
  const next = cloneState(state);
  const player = requirePlayer(next, playerId);
  const card = takeFromHand(player, cardId);
  const idx = player.body.findIndex((s) => s.slotId === target.targetSlotId);
  const old = player.body[idx];
  if (idx === -1 || !old) badTarget('MUTANT');

  next.decks.discardPile.push(old.organCard, ...old.modifiers);
  player.body[idx] = {
    slotId: `slot-${card.id}`,
    organCard: card,
    modifiers: [],
    status: 'HEALTHY',
  };
  return next;
}

/** SPEC §4.2.1: aplicar VIRUS. */
export function playVirus(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target)) badTarget('VIRUS');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const virus = takeFromHand(actor, cardId);
  const owner = requirePlayer(next, target.targetPlayerId);
  const slot = requireSlot(owner, target.targetSlotId);

  switch (slot.status) {
    case 'HEALTHY':
      slot.modifiers.push(virus);
      slot.status = computeOrganStatus(slot.modifiers);
      break;
    case 'VACCINATED':
      next.decks.discardPile.push(...slot.modifiers, virus);
      slot.modifiers = [];
      slot.status = 'HEALTHY';
      break;
    case 'INFECTED':
      next.decks.discardPile.push(slot.organCard, ...slot.modifiers, virus);
      owner.body = owner.body.filter((s) => s.slotId !== slot.slotId);
      break;
    case 'IMMUNIZED':
      throw new Error('Invariant: cannot infect an immunized organ');
  }
  return next;
}

/** SPEC §4.2.2: aplicar MEDICINA (cuerpo propio; ajeno si el jugador lleva `trickOrTreatCard`). */
export function playMedicine(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target)) badTarget('MEDICINE');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const medicine = takeFromHand(actor, cardId);
  const owner = requirePlayer(next, target.targetPlayerId);
  const slot = requireSlot(owner, target.targetSlotId);

  switch (slot.status) {
    case 'HEALTHY':
    case 'VACCINATED':
      slot.modifiers.push(medicine);
      slot.status = computeOrganStatus(slot.modifiers);
      break;
    case 'INFECTED':
      next.decks.discardPile.push(...slot.modifiers, medicine);
      slot.modifiers = [];
      slot.status = 'HEALTHY';
      break;
    case 'IMMUNIZED':
      throw new Error('Invariant: cannot medicate an immunized organ');
  }
  transferTrickOrTreat(actor, owner);
  return next;
}

/** TRANSPLANT: intercambia dos OrganSlot conservando modifiers y status. */
export function playTransplant(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isTransplantTarget(target)) badTarget('TRANSPLANT');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);

  const a = requirePlayer(next, target.firstPlayerId);
  const b = requirePlayer(next, target.secondPlayerId);
  const idxA = a.body.findIndex((s) => s.slotId === target.firstSlotId);
  const idxB = b.body.findIndex((s) => s.slotId === target.secondSlotId);
  const slotA = a.body[idxA];
  const slotB = b.body[idxB];
  if (!slotA || !slotB) badTarget('TRANSPLANT');
  a.body[idxA] = slotB;
  b.body[idxB] = slotA;

  next.decks.discardPile.push(card);
  return next;
}

/** ORGAN_THIEF: roba un órgano rival (con sus modificadores) al cuerpo propio. */
export function playOrganThief(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target)) badTarget('ORGAN_THIEF');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const rival = requirePlayer(next, target.targetPlayerId);
  const slot = requireSlot(rival, target.targetSlotId);

  rival.body = rival.body.filter((s) => s.slotId !== slot.slotId);
  actor.body.push(slot);

  next.decks.discardPile.push(card);
  return next;
}

/** CONTAGION: mueve virus de órganos propios infectados a órganos rivales sanos. */
export function playContagion(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isContagionTarget(target)) badTarget('CONTAGION');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);

  for (const t of target.transfers) {
    const from = requireSlot(actor, t.fromSlotId);
    const dest = requirePlayer(next, t.toPlayerId);
    const to = requireSlot(dest, t.toSlotId);
    const virusIdx = from.modifiers.findIndex((m) => m.type === 'VIRUS');
    const virus = from.modifiers[virusIdx];
    if (!virus) badTarget('CONTAGION');
    from.modifiers.splice(virusIdx, 1);
    from.status = computeOrganStatus(from.modifiers);
    to.modifiers.push(virus);
    to.status = computeOrganStatus(to.modifiers);
  }

  next.decks.discardPile.push(card);
  return next;
}

/**
 * LATEX_GLOVE: las manos de todos los demás jugadores van al discardPile.
 * `protectedPlayerIds` (defensores que usaron HAZMAT_SUIT, SPEC §7.5.4) conservan su mano.
 */
export function playLatexGlove(
  state: GameState,
  playerId: string,
  cardId: string,
  protectedPlayerIds: readonly string[] = [],
): GameState {
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);

  next.decks.discardPile.push(card);
  for (const p of next.players) {
    if (p.playerId === playerId || protectedPlayerIds.includes(p.playerId)) continue;
    next.decks.discardPile.push(...p.hand);
    p.hand = [];
  }
  return next;
}

/** MEDICAL_ERROR: intercambia por completo el body con el del jugador objetivo. */
export function playMedicalError(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isPlayerTarget(target)) badTarget('MEDICAL_ERROR');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const other = requirePlayer(next, target.targetPlayerId);

  const tmp = actor.body;
  actor.body = other.body;
  other.body = tmp;

  next.decks.discardPile.push(card);
  return next;
}

/**
 * QUARANTINE (SPEC §7.5.1): retira el virus (NORMAL o EVOLVED) de un órgano INFECTED, propio o
 * rival, dejándolo sin virus; el virus va a `decks.quarantinePile` y la carta al `discardPile`.
 */
export function playQuarantine(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target)) badTarget('QUARANTINE');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const owner = requirePlayer(next, target.targetPlayerId);
  const slot = requireSlot(owner, target.targetSlotId);

  const virusIdx = slot.modifiers.findIndex((m) => m.type === 'VIRUS');
  const virus = slot.modifiers[virusIdx];
  if (!virus) badTarget('QUARANTINE');
  slot.modifiers.splice(virusIdx, 1);
  slot.status = computeOrganStatus(slot.modifiers);

  next.decks.quarantinePile.push(virus);
  next.decks.discardPile.push(card);
  // SPEC §8.5.1: curar un órgano ajeno con `trickOrTreatCard` traspasa la carta.
  transferTrickOrTreat(actor, owner);
  return next;
}

/**
 * SECOND_OPINION (SPEC §7.5.2): la carta va a `discardPile` e intercambia las manos restantes
 * del jugador activo y del rival objetivo. No roba cartas (eso lo decide el flujo del turno).
 */
export function playSecondOpinion(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isPlayerTarget(target)) badTarget('SECOND_OPINION');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const other = requirePlayer(next, target.targetPlayerId);

  const tmp = actor.hand;
  actor.hand = other.hand;
  other.hand = tmp;

  next.decks.discardPile.push(card);
  return next;
}

/** OVERTIME (SPEC §7.5.3): la carta va a `discardPile`; la sub-fase la activa el flujo del turno. */
export function playOvertime(state: GameState, playerId: string, cardId: string): GameState {
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  next.decks.discardPile.push(takeFromHand(actor, cardId));
  return next;
}

/** TRICK_OR_TREAT (SPEC §8.5.1): la carta queda sobre el cuerpo del rival (no va al descarte). */
export function playTrickOrTreat(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isPlayerTarget(target)) badTarget('TRICK_OR_TREAT');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  requirePlayer(next, target.targetPlayerId).trickOrTreatCard = card;
  return next;
}

/** ALIEN_TRANSPLANT (SPEC §8.5.2): intercambia dos órganos (también IMMUNIZED) con sus modificadores. */
export function playAlienTransplant(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isAlienTransplantTarget(target)) badTarget('ALIEN_TRANSPLANT');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);

  const a = requirePlayer(next, target.sourcePlayerId);
  const b = requirePlayer(next, target.targetPlayerId);
  const idxA = a.body.findIndex((s) => s.slotId === target.sourceSlotId);
  const idxB = b.body.findIndex((s) => s.slotId === target.targetSlotId);
  const slotA = a.body[idxA];
  const slotB = b.body[idxB];
  if (!slotA || !slotB) badTarget('ALIEN_TRANSPLANT');
  a.body[idxA] = slotB;
  b.body[idxB] = slotA;

  next.decks.discardPile.push(card);
  return next;
}

/** COLOR_THIEF (SPEC §8.5.6): traslada el órgano rival (también IMMUNIZED) al cuerpo propio. */
export function playColorThief(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  return playOrganThief(state, playerId, cardId, target);
}

/**
 * FAILED_EXPERIMENT (SPEC §8.5.3). Sobre INFECTED / VACCINATED:
 * - VIRUS: extirpa el órgano infectado o destruye la vacuna.
 * - MEDICINE: cura un virus NORMAL o inmuniza el órgano vacunado (la carta queda en `modifiers`).
 */
export function playFailedExperiment(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): GameState {
  if (!target || !isSlotTarget(target) || !target.experimentMode) badTarget('FAILED_EXPERIMENT');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const owner = requirePlayer(next, target.targetPlayerId);
  const slot = requireSlot(owner, target.targetSlotId);
  const mode = target.experimentMode;

  if (slot.status === 'INFECTED') {
    if (mode === 'VIRUS') {
      next.decks.discardPile.push(slot.organCard, ...slot.modifiers, card);
      owner.body = owner.body.filter((s) => s.slotId !== slot.slotId);
    } else {
      next.decks.discardPile.push(...slot.modifiers, card);
      slot.modifiers = [];
      slot.status = 'HEALTHY';
    }
  } else if (slot.status === 'VACCINATED') {
    if (mode === 'VIRUS') {
      next.decks.discardPile.push(...slot.modifiers, card);
      slot.modifiers = [];
      slot.status = 'HEALTHY';
    } else {
      slot.modifiers.push(card);
      slot.status = computeOrganStatus(slot.modifiers);
    }
  } else {
    badTarget('FAILED_EXPERIMENT');
  }

  if (mode === 'MEDICINE') transferTrickOrTreat(actor, owner);
  return next;
}

/**
 * BODY_SWAP (SPEC §8.5.4): rota `body` y `trickOrTreatCard` entre los jugadores no protegidos en el
 * sentido elegido sobre `turnOrder` (CLOCKWISE: el cuerpo del índice i pasa al i+1). Con menos de 2
 * participantes la carta se descarta sin efecto.
 */
export function playBodySwap(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
  protectedPlayerIds: readonly string[] = [],
): GameState {
  if (!target || !isDirectionTarget(target)) badTarget('BODY_SWAP');
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  next.decks.discardPile.push(card);

  const participants = next.turnState.turnOrder
    .filter((id) => !protectedPlayerIds.includes(id))
    .map((id) => requirePlayer(next, id));
  const n = participants.length;
  if (n < 2) return next;

  const shift = target.direction === 'CLOCKWISE' ? 1 : -1;
  const snapshot = participants.map((p) => ({ body: p.body, toT: p.trickOrTreatCard ?? null }));
  snapshot.forEach((entry, i) => {
    const dest = participants[(i + shift + n) % n] as ServerPlayer;
    dest.body = entry.body;
    dest.trickOrTreatCard = entry.toT;
  });
  return next;
}

/**
 * APPARITION (SPEC §8.5.5): recupera la última carta del descarte y deja APPARITION en su lugar.
 * Registra `apparitionCardId`; el flujo del turno decide si abre `POST_APPARITION`.
 */
export function playApparition(state: GameState, playerId: string, cardId: string): GameState {
  const next = cloneState(state);
  const actor = requirePlayer(next, playerId);
  const card = takeFromHand(actor, cardId);
  const recovered = next.decks.discardPile.pop();
  if (!recovered) throw new Error('Invariant: APPARITION requires a non-empty discard pile');
  next.decks.discardPile.push(card);
  actor.hand.push(recovered);
  next.apparitionCardId = recovered.id;
  return next;
}

/** Despacha PLAY_CARD según el tipo de carta (pasos 3 del pipeline, sin robo). */
export function applyPlayCard(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
  options: { protectedPlayerIds?: readonly string[] } = {},
): GameState {
  const card = requirePlayer(state, playerId).hand.find((c) => c.id === cardId);
  if (!card) throw new Error(`Invariant: card ${cardId} not in hand`);

  switch (card.type) {
    case 'ORGAN':
      return isMutantCard(card)
        ? playMutant(state, playerId, cardId, target)
        : playOrgan(state, playerId, cardId);
    case 'VIRUS':
      return playVirus(state, playerId, cardId, target);
    case 'MEDICINE':
      return playMedicine(state, playerId, cardId, target);
    case 'TREATMENT':
      switch (card.treatmentType) {
        case 'TRANSPLANT':
          return playTransplant(state, playerId, cardId, target);
        case 'ORGAN_THIEF':
          return playOrganThief(state, playerId, cardId, target);
        case 'CONTAGION':
          return playContagion(state, playerId, cardId, target);
        case 'LATEX_GLOVE':
          return playLatexGlove(state, playerId, cardId, options.protectedPlayerIds);
        case 'MEDICAL_ERROR':
          return playMedicalError(state, playerId, cardId, target);
        case 'QUARANTINE':
          return playQuarantine(state, playerId, cardId, target);
        case 'SECOND_OPINION':
          return playSecondOpinion(state, playerId, cardId, target);
        case 'OVERTIME':
          return playOvertime(state, playerId, cardId);
        case 'TRICK_OR_TREAT':
          return playTrickOrTreat(state, playerId, cardId, target);
        case 'ALIEN_TRANSPLANT':
          return playAlienTransplant(state, playerId, cardId, target);
        case 'FAILED_EXPERIMENT':
          return playFailedExperiment(state, playerId, cardId, target);
        case 'BODY_SWAP':
          return playBodySwap(state, playerId, cardId, target, options.protectedPlayerIds);
        case 'APPARITION':
          return playApparition(state, playerId, cardId);
        case 'COLOR_THIEF':
          return playColorThief(state, playerId, cardId, target);
        default:
          throw new Error('Invariant: unknown treatment');
      }
  }
}

/** DISCARD: mueve 1-3 cartas de la mano al discardPile. */
export function applyDiscard(
  state: GameState,
  playerId: string,
  cardIds: readonly string[],
): GameState {
  const next = cloneState(state);
  const player = requirePlayer(next, playerId);
  for (const id of cardIds) {
    next.decks.discardPile.push(takeFromHand(player, id));
  }
  return next;
}

// ---------------------------------------------------------------------------
// Robo de cartas
// ---------------------------------------------------------------------------

/** Roba `count` cartas para un jugador (con reciclaje del discardPile si hace falta). */
export function drawForPlayer(
  state: GameState,
  playerId: string,
  count: number,
  rng: Rng,
): GameState {
  const next = cloneState(state);
  const player = requirePlayer(next, playerId);
  const { cards, decks } = drawCards(next.decks, count, rng);
  player.hand.push(...cards);
  next.decks = decks;
  return next;
}

/** Paso 4: repone la mano hasta HAND_SIZE (3). */
export function refillHand(state: GameState, playerId: string, rng: Rng): GameState {
  const player = requirePlayer(state, playerId);
  const needed = HAND_SIZE - player.hand.length;
  if (needed <= 0) return cloneState(state);
  return drawForPlayer(state, playerId, needed, rng);
}

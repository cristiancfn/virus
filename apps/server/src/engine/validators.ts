import type {
  Card,
  ExperimentMode,
  GameActionPayload,
  GameState,
  OrganSlot,
  OrganStatus,
  PlayCardTarget,
  ServerPlayer,
  SwapDirection,
} from '@virus/shared';
import { MAX_DISCARD_CARDS } from '@virus/shared';

// ---------------------------------------------------------------------------
// Tipos de resultado de validación
// ---------------------------------------------------------------------------

export type EngineErrorCode =
  | 'GAME_NOT_IN_PROGRESS'
  | 'PLAYER_NOT_FOUND'
  | 'NOT_YOUR_TURN'
  | 'CARD_NOT_IN_HAND'
  | 'INVALID_DISCARD_COUNT'
  | 'INVALID_TARGET'
  | 'DUPLICATE_ORGAN_COLOR'
  | 'INCOMPATIBLE_COLOR'
  | 'ORGAN_IMMUNIZED'
  | 'ORGAN_NOT_HEALTHY'
  | 'SAME_PLAYER'
  | 'EMPTY_TRANSFERS'
  | 'BIONIC_ORGAN_PROTECTED'
  | 'EVOLVED_VIRUS_RESISTANT'
  | 'ORGAN_NOT_INFECTED'
  | 'HAZMAT_REACTION_ONLY'
  | 'TREATMENT_NOT_IMPLEMENTED'
  | 'REACTION_PENDING'
  | 'INVALID_PHASE'
  | 'DISCARD_NOT_ALLOWED'
  | 'REDIRECT_REQUIRED'
  | 'EXCLUDED_TARGET'
  | 'NO_PENDING_REACTION'
  | 'NOT_A_DEFENDER'
  | 'ALREADY_RESPONDED'
  | 'INVALID_REACTION'
  | 'TRICK_OR_TREAT_ALREADY_PLACED'
  | 'EXPERIMENT_INVALID_STATE'
  | 'NO_DISCARD_CARD'
  | 'APPARITION_CARD_ONLY';

export interface EngineError {
  code: EngineErrorCode;
  message: string;
}

export type ValidationResult = { ok: true } | { ok: false; error: EngineError };

const OK: ValidationResult = { ok: true };

function fail(code: EngineErrorCode, message: string): ValidationResult {
  return { ok: false, error: { code, message } };
}

// ---------------------------------------------------------------------------
// Helpers de consulta (puros, no lanzan)
// ---------------------------------------------------------------------------

export function findPlayer(state: GameState, playerId: string): ServerPlayer | undefined {
  return state.players.find((p) => p.playerId === playerId);
}

export function findSlot(player: ServerPlayer, slotId: string): OrganSlot | undefined {
  return player.body.find((s) => s.slotId === slotId);
}

/**
 * Estado derivado de los modificadores apilados (SPEC §4.2 y §7.4).
 * Una Medicina EXPERIMENTAL apilada inmuniza el órgano de forma instantánea.
 */
export function computeOrganStatus(modifiers: readonly Card[]): OrganStatus {
  if (modifiers.some((m) => m.type === 'VIRUS')) return 'INFECTED';
  // SPEC §8.5.3: un FAILED_EXPERIMENT apilado en modo MEDICINE actúa como una medicina más.
  const medicines = modifiers.filter(
    (m) => m.type === 'MEDICINE' || m.treatmentType === 'FAILED_EXPERIMENT',
  );
  if (medicines.length >= 2 || medicines.some((m) => m.variant === 'EXPERIMENTAL')) {
    return 'IMMUNIZED';
  }
  if (medicines.length === 1) return 'VACCINATED';
  return 'HEALTHY';
}

/** SPEC §7.4.1: el Órgano Biónico no admite ningún VIRUS ni MEDICINE. */
export function isBionicSlot(slot: OrganSlot): boolean {
  return slot.organCard.color === 'BIONIC' || slot.organCard.variant === 'BIONIC';
}

/** SPEC §7.4.2: el órgano está infectado con un Virus Evolucionado. */
export function hasEvolvedVirus(slot: OrganSlot): boolean {
  return slot.status === 'INFECTED' && slot.modifiers.some((m) => m.type === 'VIRUS' && m.variant === 'EVOLVED');
}

/** SPEC §4.1 (punto 1): compatibilidad base de color entre un modificador y el órgano. */
export function isColorCompatible(modifier: Card, slot: OrganSlot): boolean {
  return (
    modifier.color === slot.organCard.color ||
    modifier.color === 'MULTICOLOR' ||
    slot.organCard.color === 'MULTICOLOR'
  );
}

/**
 * SPEC §4.1 (puntos 1-3): compatibilidad de un modificador al jugarse sobre un OrganSlot,
 * incluyendo las vulnerabilidades del Virus y la Medicina Multicolor.
 * - Medicina MULTICOLOR apilada (VACCINATED): cualquier VIRUS es válido.
 * - Virus MULTICOLOR apilado (INFECTED): cualquier MEDICINE es válida.
 */
export function canModifierTargetSlot(modifier: Card, slot: OrganSlot): boolean {
  if (
    modifier.type === 'VIRUS' &&
    slot.status === 'VACCINATED' &&
    slot.modifiers[0]?.type === 'MEDICINE' &&
    slot.modifiers[0].color === 'MULTICOLOR'
  ) {
    return true;
  }
  if (
    modifier.type === 'MEDICINE' &&
    slot.status === 'INFECTED' &&
    slot.modifiers[0]?.type === 'VIRUS' &&
    slot.modifiers[0].color === 'MULTICOLOR'
  ) {
    return true;
  }
  return isColorCompatible(modifier, slot);
}

/** Un órgano cuenta para la victoria si NO está infectado (SPEC §1). */
export function isHealthyForVictory(slot: OrganSlot): boolean {
  return slot.status === 'HEALTHY' || slot.status === 'VACCINATED' || slot.status === 'IMMUNIZED';
}

export function countHealthyOrgans(player: ServerPlayer): number {
  return player.body.filter(isHealthyForVictory).length;
}

/** SPEC §8.5.1: un jugador con `trickOrTreatCard` no puede ganar. */
export function hasTrickOrTreat(player: ServerPlayer): boolean {
  return !!player.trickOrTreatCard;
}

/** SPEC §8.4: el Órgano Mutante (`variant: 'MUTANT'`, color `ORANGE`). */
export function isMutantCard(card: Card): boolean {
  return card.type === 'ORGAN' && (card.variant === 'MUTANT' || card.color === 'ORANGE');
}

export function hasOrganColor(body: readonly OrganSlot[], color: Card['color']): boolean {
  return body.some((s) => s.organCard.color === color);
}

// ---------------------------------------------------------------------------
// Type guards de PlayCardTarget
// ---------------------------------------------------------------------------

export type SlotTarget = { targetPlayerId: string; targetSlotId: string };
export type TransplantTarget = {
  firstPlayerId: string;
  firstSlotId: string;
  secondPlayerId: string;
  secondSlotId: string;
};
export type ContagionTarget = {
  transfers: Array<{ fromSlotId: string; toPlayerId: string; toSlotId: string }>;
};
export type PlayerTarget = { targetPlayerId: string };
export type AlienTransplantTarget = {
  sourcePlayerId: string;
  sourceSlotId: string;
  targetPlayerId: string;
  targetSlotId: string;
};
export type DirectionTarget = { direction: SwapDirection };

export function isSlotTarget(t: PlayCardTarget): t is SlotTarget & { experimentMode?: ExperimentMode } {
  return t !== null && 'targetPlayerId' in t && 'targetSlotId' in t && !('sourcePlayerId' in t);
}
export function isAlienTransplantTarget(t: PlayCardTarget): t is AlienTransplantTarget {
  return t !== null && 'sourcePlayerId' in t && 'targetPlayerId' in t;
}
export function isDirectionTarget(t: PlayCardTarget): t is DirectionTarget {
  return t !== null && 'direction' in t;
}
export function isTransplantTarget(t: PlayCardTarget): t is TransplantTarget {
  return t !== null && 'firstPlayerId' in t && 'secondPlayerId' in t;
}
export function isContagionTarget(t: PlayCardTarget): t is ContagionTarget {
  return t !== null && 'transfers' in t;
}
export function isPlayerTarget(t: PlayCardTarget): t is PlayerTarget {
  return t !== null && 'targetPlayerId' in t && !('targetSlotId' in t);
}

// ---------------------------------------------------------------------------
// Paso 1 del pipeline: turno y propiedad
// ---------------------------------------------------------------------------

export function validateTurn(state: GameState, playerId: string): ValidationResult {
  if (state.status !== 'IN_PROGRESS') {
    return fail('GAME_NOT_IN_PROGRESS', 'La partida no está en curso.');
  }
  if (!findPlayer(state, playerId)) {
    return fail('PLAYER_NOT_FOUND', 'Jugador no encontrado.');
  }
  if (state.turnState.currentPlayerId !== playerId) {
    return fail('NOT_YOUR_TURN', 'No es tu turno.');
  }
  if (state.pendingReaction) {
    return fail('REACTION_PENDING', 'Hay una reacción pendiente: espera su resolución.');
  }
  return OK;
}

// ---------------------------------------------------------------------------
// Paso 2 del pipeline: reglas de dominio
// ---------------------------------------------------------------------------

export function validateDiscard(
  state: GameState,
  playerId: string,
  cardIds: readonly string[],
): ValidationResult {
  const turn = validateTurn(state, playerId);
  if (!turn.ok) return turn;
  const player = findPlayer(state, playerId) as ServerPlayer;

  if (
    state.turnSubPhase === 'POST_SECOND_OPINION' ||
    state.turnSubPhase === 'OVERTIME' ||
    state.turnSubPhase === 'MUST_REDIRECT' ||
    state.turnSubPhase === 'POST_APPARITION'
  ) {
    return fail(
      'DISCARD_NOT_ALLOWED',
      'No puedes descartar durante Segunda Opinión, Horas Extra, Aparición ni una redirección obligatoria.',
    );
  }
  if (cardIds.length < 1 || cardIds.length > MAX_DISCARD_CARDS) {
    return fail('INVALID_DISCARD_COUNT', 'Debes descartar entre 1 y 3 cartas.');
  }
  if (new Set(cardIds).size !== cardIds.length) {
    return fail('CARD_NOT_IN_HAND', 'Cartas duplicadas en el descarte.');
  }
  for (const id of cardIds) {
    if (!player.hand.some((c) => c.id === id)) {
      return fail('CARD_NOT_IN_HAND', 'La carta no está en tu mano.');
    }
  }
  return OK;
}

export function validatePlayCard(
  state: GameState,
  playerId: string,
  cardId: string,
  target: PlayCardTarget,
): ValidationResult {
  const turn = validateTurn(state, playerId);
  if (!turn.ok) return turn;
  const player = findPlayer(state, playerId) as ServerPlayer;

  const card = player.hand.find((c) => c.id === cardId);
  if (!card) return fail('CARD_NOT_IN_HAND', 'La carta no está en tu mano.');

  if (state.turnSubPhase === 'MUST_REDIRECT') {
    // SPEC §7.5.4: solo se admite la carta atacante, hacia un objetivo que excluya al defensor.
    const redirect = state.pendingRedirect;
    if (!redirect || redirect.card.id !== card.id) {
      return fail('REDIRECT_REQUIRED', 'Debes redirigir la carta bloqueada por el Traje de Protección.');
    }
    const result = validatePlayTarget(state, player, card, target);
    if (!result.ok) return result;
    const involved = involvedPlayerIds(card, target);
    if (involved.some((id) => redirect.excludedPlayerIds.includes(id))) {
      return fail('EXCLUDED_TARGET', 'No puedes redirigir la jugada hacia el jugador que se protegió.');
    }
    return OK;
  }

  // SPEC §8.5.5: en POST_APPARITION solo puede jugarse la carta recuperada.
  if (state.turnSubPhase === 'POST_APPARITION' && card.id !== state.apparitionCardId) {
    return fail(
      'APPARITION_CARD_ONLY',
      'Tras Aparición solo puedes jugar la carta recuperada o terminar el turno.',
    );
  }

  return validatePlayTarget(state, player, card, target);
}

/**
 * Jugadores sobre los que recae el efecto de una carta según su objetivo (el propio atacante
 * puede aparecer, p. ej. un VIRUS sobre su órgano o un TRANSPLANT que lo incluye).
 * `LATEX_GLOVE` no tiene objetivo explícito: se resuelve aparte (afecta a todos los rivales).
 */
export function involvedPlayerIds(card: Card, target: PlayCardTarget): string[] {
  if (target === null) return [];
  if (isContagionTarget(target)) return [...new Set(target.transfers.map((t) => t.toPlayerId))];
  if (isTransplantTarget(target)) return [target.firstPlayerId, target.secondPlayerId];
  if (isAlienTransplantTarget(target)) return [target.sourcePlayerId, target.targetPlayerId];
  if (isDirectionTarget(target)) return [];
  if (card.type === 'MEDICINE' || card.type === 'ORGAN') return [];
  return [target.targetPlayerId];
}

/**
 * Validación de dominio de la jugada (carta + objetivo) sin comprobar turno ni mano.
 * Reutilizada por el motor para enumerar objetivos válidos de una redirección.
 */
export function validatePlayTarget(
  state: GameState,
  player: ServerPlayer,
  card: Card,
  target: PlayCardTarget,
): ValidationResult {
  switch (card.type) {
    case 'ORGAN':
      return validateOrgan(player, card, target);
    case 'VIRUS':
      return validateVirus(state, card, target);
    case 'MEDICINE':
      return validateMedicine(state, player, card, target);
    case 'TREATMENT':
      return validateTreatment(state, player, card, target);
  }
}

/**
 * SPEC §8.4: el Órgano Mutante exige elegir un órgano propio (cualquier estado) a reemplazar y
 * solo puede haber uno por cuerpo.
 */
function validateMutant(player: ServerPlayer, target: PlayCardTarget): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'El Órgano Mutante requiere uno de tus órganos como objetivo.');
  }
  if (target.targetPlayerId !== player.playerId) {
    return fail('INVALID_TARGET', 'El Órgano Mutante solo puede reemplazar un órgano propio.');
  }
  if (!findSlot(player, target.targetSlotId)) {
    return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  }
  if (player.body.some((s) => isMutantCard(s.organCard))) {
    return fail('DUPLICATE_ORGAN_COLOR', 'Ya tienes un Órgano Mutante.');
  }
  return OK;
}

function validateOrgan(player: ServerPlayer, card: Card, target: PlayCardTarget): ValidationResult {
  if (isMutantCard(card)) return validateMutant(player, target);
  if (target !== null) return fail('INVALID_TARGET', 'Un órgano no requiere objetivo.');
  if (hasOrganColor(player.body, card.color)) {
    return fail('DUPLICATE_ORGAN_COLOR', 'Ya tienes un órgano de ese color.');
  }
  return OK;
}

function validateVirus(state: GameState, card: Card, target: PlayCardTarget): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'El virus requiere un órgano objetivo.');
  }
  const owner = findPlayer(state, target.targetPlayerId);
  const slot = owner ? findSlot(owner, target.targetSlotId) : undefined;
  if (!owner || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (isBionicSlot(slot)) {
    return fail('BIONIC_ORGAN_PROTECTED', 'El Órgano Biónico no puede recibir virus.');
  }
  if (!canModifierTargetSlot(card, slot)) {
    return fail('INCOMPATIBLE_COLOR', 'El virus no es compatible con ese órgano.');
  }
  if (slot.status === 'IMMUNIZED') {
    return fail('ORGAN_IMMUNIZED', 'Un órgano inmunizado no puede ser infectado.');
  }
  return OK;
}

function validateMedicine(
  state: GameState,
  player: ServerPlayer,
  card: Card,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'La medicina requiere un órgano objetivo.');
  }
  // SPEC §8.5.1: solo quien lleva `trickOrTreatCard` puede medicar órganos de otros jugadores.
  if (target.targetPlayerId !== player.playerId && !hasTrickOrTreat(player)) {
    return fail('INVALID_TARGET', 'La medicina solo puede aplicarse en tu propio cuerpo.');
  }
  const owner = findPlayer(state, target.targetPlayerId);
  const slot = owner ? findSlot(owner, target.targetSlotId) : undefined;
  if (!owner || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (isBionicSlot(slot)) {
    return fail('BIONIC_ORGAN_PROTECTED', 'El Órgano Biónico no puede recibir medicinas.');
  }
  if (hasEvolvedVirus(slot) && card.variant !== 'EXPERIMENTAL') {
    return fail(
      'EVOLVED_VIRUS_RESISTANT',
      'Un Virus Evolucionado solo puede curarse con una Medicina Experimental.',
    );
  }
  if (!canModifierTargetSlot(card, slot)) {
    return fail('INCOMPATIBLE_COLOR', 'La medicina no es compatible con ese órgano.');
  }
  if (slot.status === 'IMMUNIZED') {
    return fail('ORGAN_IMMUNIZED', 'El órgano ya está inmunizado.');
  }
  return OK;
}

function validateTreatment(
  state: GameState,
  player: ServerPlayer,
  card: Card,
  target: PlayCardTarget,
): ValidationResult {
  switch (card.treatmentType) {
    case 'TRANSPLANT':
      return validateTransplant(state, target);
    case 'ORGAN_THIEF':
      return validateOrganThief(state, player, target);
    case 'CONTAGION':
      return validateContagion(state, player, target);
    case 'LATEX_GLOVE':
      return target === null
        ? OK
        : fail('INVALID_TARGET', 'El Guante de Látex no requiere objetivo.');
    case 'MEDICAL_ERROR':
      return validateMedicalError(state, player, target);
    case 'QUARANTINE':
      return validateQuarantine(state, target);
    case 'HAZMAT_SUIT':
      return fail(
        'HAZMAT_REACTION_ONLY',
        'El Traje de Protección solo puede usarse como reacción en el turno de otro jugador.',
      );
    case 'SECOND_OPINION':
      // SPEC §7.5.2: mismo contrato de objetivo que MEDICAL_ERROR ({ targetPlayerId } de un rival).
      return validateMedicalError(state, player, target);
    case 'OVERTIME':
      return target === null
        ? OK
        : fail('INVALID_TARGET', 'Horas Extra no requiere objetivo.');
    case 'TRICK_OR_TREAT':
      return validateTrickOrTreat(state, player, target);
    case 'ALIEN_TRANSPLANT':
      return validateAlienTransplant(state, target);
    case 'FAILED_EXPERIMENT':
      return validateFailedExperiment(state, player, target);
    case 'BODY_SWAP':
      return target !== null && isDirectionTarget(target)
        ? OK
        : fail('INVALID_TARGET', 'Cambio de Cuerpos requiere un sentido de rotación.');
    case 'APPARITION':
      if (target !== null) return fail('INVALID_TARGET', 'Aparición no requiere objetivo.');
      return state.decks.discardPile.length > 0
        ? OK
        : fail('NO_DISCARD_CARD', 'No hay cartas en el descarte para recuperar.');
    case 'COLOR_THIEF':
      return validateColorThief(state, player, card, target);
    default:
      return fail('INVALID_TARGET', 'Tratamiento desconocido.');
  }
}

function validateTransplant(state: GameState, target: PlayCardTarget): ValidationResult {
  if (target === null || !isTransplantTarget(target)) {
    return fail('INVALID_TARGET', 'El Trasplante requiere dos órganos objetivo.');
  }
  if (target.firstPlayerId === target.secondPlayerId) {
    return fail('SAME_PLAYER', 'Los órganos deben pertenecer a jugadores distintos.');
  }
  const a = findPlayer(state, target.firstPlayerId);
  const b = findPlayer(state, target.secondPlayerId);
  const slotA = a ? findSlot(a, target.firstSlotId) : undefined;
  const slotB = b ? findSlot(b, target.secondSlotId) : undefined;
  if (!a || !b || !slotA || !slotB) {
    return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  }
  if (slotA.status === 'IMMUNIZED' || slotB.status === 'IMMUNIZED') {
    return fail('ORGAN_IMMUNIZED', 'No se pueden trasplantar órganos inmunizados.');
  }
  const bodyAAfter = a.body.filter((s) => s.slotId !== slotA.slotId);
  const bodyBAfter = b.body.filter((s) => s.slotId !== slotB.slotId);
  if (
    hasOrganColor(bodyAAfter, slotB.organCard.color) ||
    hasOrganColor(bodyBAfter, slotA.organCard.color)
  ) {
    return fail('DUPLICATE_ORGAN_COLOR', 'El intercambio dejaría un color duplicado.');
  }
  return OK;
}

function validateOrganThief(
  state: GameState,
  player: ServerPlayer,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'El Ladrón de Órganos requiere un órgano objetivo.');
  }
  if (target.targetPlayerId === player.playerId) {
    return fail('SAME_PLAYER', 'Debes robar un órgano a un rival.');
  }
  const rival = findPlayer(state, target.targetPlayerId);
  const slot = rival ? findSlot(rival, target.targetSlotId) : undefined;
  if (!rival || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (slot.status === 'IMMUNIZED') {
    return fail('ORGAN_IMMUNIZED', 'No se puede robar un órgano inmunizado.');
  }
  if (hasOrganColor(player.body, slot.organCard.color)) {
    return fail('DUPLICATE_ORGAN_COLOR', 'Ya tienes un órgano de ese color.');
  }
  return OK;
}

function validateContagion(
  state: GameState,
  player: ServerPlayer,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isContagionTarget(target)) {
    return fail('INVALID_TARGET', 'El Contagio requiere una lista de transferencias.');
  }
  if (target.transfers.length === 0) {
    return fail('EMPTY_TRANSFERS', 'Debes transferir al menos un virus.');
  }
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  for (const t of target.transfers) {
    if (usedFrom.has(t.fromSlotId) || usedTo.has(t.toSlotId)) {
      return fail('INVALID_TARGET', 'Transferencia duplicada.');
    }
    usedFrom.add(t.fromSlotId);
    usedTo.add(t.toSlotId);

    const from = findSlot(player, t.fromSlotId);
    if (!from) return fail('INVALID_TARGET', 'El órgano de origen no es tuyo.');
    if (from.status !== 'INFECTED') {
      return fail('INVALID_TARGET', 'El órgano de origen no está infectado.');
    }
    if (t.toPlayerId === player.playerId) {
      return fail('SAME_PLAYER', 'El destino debe ser otro jugador.');
    }
    const dest = findPlayer(state, t.toPlayerId);
    const to = dest ? findSlot(dest, t.toSlotId) : undefined;
    if (!dest || !to) return fail('INVALID_TARGET', 'Órgano destino inexistente.');
    if (isBionicSlot(to)) {
      return fail('BIONIC_ORGAN_PROTECTED', 'El Órgano Biónico no puede recibir virus.');
    }
    if (to.status !== 'HEALTHY') {
      return fail('ORGAN_NOT_HEALTHY', 'El órgano destino debe estar completamente libre.');
    }
    const virus = from.modifiers.find((m) => m.type === 'VIRUS');
    if (!virus || !isColorCompatible(virus, to)) {
      return fail('INCOMPATIBLE_COLOR', 'El virus no es compatible con el órgano destino.');
    }
  }
  return OK;
}

/** SPEC §7.5.1: retira el virus de cualquier órgano INFECTED (propio o rival). */
function validateQuarantine(state: GameState, target: PlayCardTarget): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'La Cuarentena requiere un órgano infectado como objetivo.');
  }
  const owner = findPlayer(state, target.targetPlayerId);
  const slot = owner ? findSlot(owner, target.targetSlotId) : undefined;
  if (!owner || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (slot.status !== 'INFECTED') {
    return fail('ORGAN_NOT_INFECTED', 'El órgano objetivo no está infectado.');
  }
  return OK;
}

function validateMedicalError(
  state: GameState,
  player: ServerPlayer,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isPlayerTarget(target)) {
    return fail('INVALID_TARGET', 'El Error Médico requiere un jugador objetivo.');
  }
  if (target.targetPlayerId === player.playerId) {
    return fail('SAME_PLAYER', 'Debes elegir a otro jugador.');
  }
  if (!findPlayer(state, target.targetPlayerId)) {
    return fail('PLAYER_NOT_FOUND', 'Jugador objetivo inexistente.');
  }
  return OK;
}

/** SPEC §8.5.1: coloca `TRICK_OR_TREAT` sobre un rival que aún no la tiene. */
function validateTrickOrTreat(
  state: GameState,
  player: ServerPlayer,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isPlayerTarget(target)) {
    return fail('INVALID_TARGET', 'Truco o Trato requiere un jugador objetivo.');
  }
  if (target.targetPlayerId === player.playerId) {
    return fail('SAME_PLAYER', 'Debes elegir a un rival.');
  }
  const rival = findPlayer(state, target.targetPlayerId);
  if (!rival) return fail('PLAYER_NOT_FOUND', 'Jugador objetivo inexistente.');
  if (hasTrickOrTreat(rival)) {
    return fail('TRICK_OR_TREAT_ALREADY_PLACED', 'Ese jugador ya tiene Truco o Trato.');
  }
  return OK;
}

/** SPEC §8.5.2: como TRANSPLANT pero admite órganos IMMUNIZED. */
function validateAlienTransplant(state: GameState, target: PlayCardTarget): ValidationResult {
  if (target === null || !isAlienTransplantTarget(target)) {
    return fail('INVALID_TARGET', 'El Trasplante Alienígena requiere dos órganos objetivo.');
  }
  if (target.sourcePlayerId === target.targetPlayerId) {
    return fail('SAME_PLAYER', 'Los órganos deben pertenecer a jugadores distintos.');
  }
  const a = findPlayer(state, target.sourcePlayerId);
  const b = findPlayer(state, target.targetPlayerId);
  const slotA = a ? findSlot(a, target.sourceSlotId) : undefined;
  const slotB = b ? findSlot(b, target.targetSlotId) : undefined;
  if (!a || !b || !slotA || !slotB) {
    return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  }
  const bodyAAfter = a.body.filter((s) => s.slotId !== slotA.slotId);
  const bodyBAfter = b.body.filter((s) => s.slotId !== slotB.slotId);
  if (
    hasOrganColor(bodyAAfter, slotB.organCard.color) ||
    hasOrganColor(bodyBAfter, slotA.organCard.color)
  ) {
    return fail('DUPLICATE_ORGAN_COLOR', 'El intercambio dejaría un color duplicado.');
  }
  return OK;
}

/** SPEC §8.5.6: roba el órgano de un rival cuyo color coincide con el de la carta (incluso IMMUNIZED). */
function validateColorThief(
  state: GameState,
  player: ServerPlayer,
  card: Card,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'Ladrones de Colores requiere un órgano objetivo.');
  }
  if (target.targetPlayerId === player.playerId) {
    return fail('SAME_PLAYER', 'Debes robar un órgano a un rival.');
  }
  const rival = findPlayer(state, target.targetPlayerId);
  const slot = rival ? findSlot(rival, target.targetSlotId) : undefined;
  if (!rival || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (slot.organCard.color !== card.color) {
    return fail('INCOMPATIBLE_COLOR', 'El órgano no coincide con el color de la carta.');
  }
  if (hasOrganColor(player.body, slot.organCard.color)) {
    return fail('DUPLICATE_ORGAN_COLOR', 'Ya tienes un órgano de ese color.');
  }
  return OK;
}

/**
 * SPEC §8.5.3: sobre cualquier órgano INFECTED o VACCINATED. En modo `MEDICINE` sobre un órgano
 * ajeno solo puede jugarlo quien lleva `trickOrTreatCard` (SPEC §8.5.1).
 */
function validateFailedExperiment(
  state: GameState,
  player: ServerPlayer,
  target: PlayCardTarget,
): ValidationResult {
  if (target === null || !isSlotTarget(target)) {
    return fail('INVALID_TARGET', 'Experimento Fallido requiere un órgano objetivo.');
  }
  const mode = target.experimentMode;
  if (mode !== 'VIRUS' && mode !== 'MEDICINE') {
    return fail('INVALID_TARGET', 'Experimento Fallido requiere un modo (VIRUS o MEDICINE).');
  }
  const owner = findPlayer(state, target.targetPlayerId);
  const slot = owner ? findSlot(owner, target.targetSlotId) : undefined;
  if (!owner || !slot) return fail('INVALID_TARGET', 'Órgano objetivo inexistente.');
  if (slot.status !== 'INFECTED' && slot.status !== 'VACCINATED') {
    return fail(
      'EXPERIMENT_INVALID_STATE',
      'Experimento Fallido solo sirve sobre órganos infectados o vacunados.',
    );
  }
  if (mode === 'MEDICINE') {
    if (owner.playerId !== player.playerId && !hasTrickOrTreat(player)) {
      return fail('INVALID_TARGET', 'Como medicina solo puede aplicarse en tu propio cuerpo.');
    }
    if (hasEvolvedVirus(slot)) {
      return fail(
        'EVOLVED_VIRUS_RESISTANT',
        'Un Virus Evolucionado no puede curarse con una medicina estándar.',
      );
    }
  }
  return OK;
}

// ---------------------------------------------------------------------------
// Punto de entrada unificado
// ---------------------------------------------------------------------------

/** SPEC §7.5 y §8.5.5: END_TURN solo cierra POST_SECOND_OPINION, OVERTIME o POST_APPARITION. */
export function validateEndTurn(state: GameState, playerId: string): ValidationResult {
  const turn = validateTurn(state, playerId);
  if (!turn.ok) return turn;
  if (
    state.turnSubPhase !== 'POST_SECOND_OPINION' &&
    state.turnSubPhase !== 'OVERTIME' &&
    state.turnSubPhase !== 'POST_APPARITION'
  ) {
    return fail(
      'INVALID_PHASE',
      'Solo puedes terminar el turno durante Segunda Opinión, Horas Extra o Aparición.',
    );
  }
  return OK;
}

export function validateAction(state: GameState, action: GameActionPayload): ValidationResult {
  if (action.actionType === 'DISCARD') {
    return validateDiscard(state, action.playerId, action.payload.cardIds);
  }
  if (action.actionType === 'END_TURN') {
    return validateEndTurn(state, action.playerId);
  }
  return validatePlayCard(state, action.playerId, action.payload.cardId, action.payload.target);
}

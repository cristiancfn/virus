import type { Card, ClientGameStateDTO, OrganSlot, PublicOpponentDTO } from '@virus/shared';
import {
  COLOR_STYLES,
  getSlotVirus,
  isBionicSlot,
  isColorCompatible,
  isEvolvedInfected,
  isMutantCard,
  isMutantSlot,
} from './cardMeta';
import type { SlotHighlight } from './OrganSlotView';

/**
 * Máquina de estados LOCAL de la UI (solo selección de objetivos). El cliente jamás calcula el
 * resultado de una jugada: estas utilidades únicamente resaltan opciones plausibles; el servidor
 * valida y resuelve (AGENTS.md §3.1).
 */


export interface ContagionTransfer {
  fromSlotId: string;
  toPlayerId: string;
  toSlotId: string;
}

/** Jugadores que NO pueden ser objetivo (redirección tras HAZMAT_SUIT, SPEC §7.5.4). */
interface Excludable {
  excludedPlayerIds?: readonly string[];
}

export type Interaction =
  | { kind: 'IDLE' }
  | { kind: 'DISCARD'; selected: string[] }
  /** VIRUS, MEDICINE, ORGAN_THIEF, QUARANTINE, COLOR_THIEF u Órgano Mutante: elegir un OrganSlot. */
  | ({ kind: 'TARGET_SLOT'; card: Card } & Excludable)
  /** MEDICAL_ERROR, SECOND_OPINION o TRICK_OR_TREAT: elegir un rival. */
  | ({ kind: 'TARGET_PLAYER'; card: Card } & Excludable)
  /** TRANSPLANT o ALIEN_TRANSPLANT (este último admite órganos inmunizados). */
  | ({
      kind: 'TRANSPLANT';
      card: Card;
      first: { playerId: string; slotId: string } | null;
    } & Excludable)
  /** FAILED_EXPERIMENT: elegir órgano y luego el modo (Virus / Medicina). */
  | ({
      kind: 'EXPERIMENT';
      card: Card;
      chosen: { playerId: string; slotId: string } | null;
    } & Excludable)
  /** BODY_SWAP: elegir sentido de rotación. */
  | ({ kind: 'BODY_SWAP'; card: Card } & Excludable)
  | ({
      kind: 'CONTAGION';
      card: Card;
      transfers: ContagionTransfer[];
      pendingFromSlotId: string | null;
    } & Excludable);

export const IDLE: Interaction = { kind: 'IDLE' };

/** Aviso mostrado al tocar un HAZMAT_SUIT fuera del modo descarte (SPEC §7.5.4). */
export const HAZMAT_OWN_TURN_NOTICE =
  'El Traje de Protección solo se usa como reacción cuando te atacan';

/** Resultado de tocar una carta de la mano durante el turno propio. */
export type CardStart =
  | { kind: 'PLAY_DIRECT' }
  | { kind: 'HAZMAT_BLOCKED' }
  | { kind: 'INTERACTION'; interaction: Interaction };

/**
 * Decide cómo se juega una carta: directo (`target: null`), con selección de objetivos o bloqueada.
 * `excludedPlayerIds` se usa en redirecciones obligatorias.
 */
export function startInteractionFor(
  card: Card,
  excludedPlayerIds?: readonly string[],
): CardStart {
  const ex = excludedPlayerIds ? { excludedPlayerIds } : {};
  const t = card.treatmentType;

  if (t === 'HAZMAT_SUIT') return { kind: 'HAZMAT_BLOCKED' };
  // Órgano Mutante (SPEC §8.4): requiere elegir un órgano propio a reemplazar.
  if (isMutantCard(card)) {
    return { kind: 'INTERACTION', interaction: { kind: 'TARGET_SLOT', card, ...ex } };
  }
  if (
    card.type === 'ORGAN' ||
    t === 'LATEX_GLOVE' ||
    t === 'OVERTIME' ||
    t === 'APPARITION'
  ) {
    return { kind: 'PLAY_DIRECT' };
  }
  if (
    card.type === 'VIRUS' ||
    card.type === 'MEDICINE' ||
    t === 'ORGAN_THIEF' ||
    t === 'QUARANTINE' ||
    t === 'COLOR_THIEF'
  ) {
    return { kind: 'INTERACTION', interaction: { kind: 'TARGET_SLOT', card, ...ex } };
  }
  if (t === 'MEDICAL_ERROR' || t === 'SECOND_OPINION' || t === 'TRICK_OR_TREAT') {
    return { kind: 'INTERACTION', interaction: { kind: 'TARGET_PLAYER', card, ...ex } };
  }
  if (t === 'TRANSPLANT' || t === 'ALIEN_TRANSPLANT') {
    return { kind: 'INTERACTION', interaction: { kind: 'TRANSPLANT', card, first: null, ...ex } };
  }
  if (t === 'FAILED_EXPERIMENT') {
    return { kind: 'INTERACTION', interaction: { kind: 'EXPERIMENT', card, chosen: null, ...ex } };
  }
  if (t === 'BODY_SWAP') {
    return { kind: 'INTERACTION', interaction: { kind: 'BODY_SWAP', card, ...ex } };
  }
  if (t === 'CONTAGION') {
    return {
      kind: 'INTERACTION',
      interaction: { kind: 'CONTAGION', card, transfers: [], pendingFromSlotId: null, ...ex },
    };
  }
  return { kind: 'PLAY_DIRECT' };
}

export function bodyOf(game: ClientGameStateDTO, playerId: string): OrganSlot[] {
  if (game.me.playerId === playerId) return game.me.body;
  return game.opponents.find((o) => o.playerId === playerId)?.body ?? [];
}

/**
 * Motivo por el que una carta de la mano no puede jugarse ahora mismo (solo ayuda visual; el
 * servidor valida). `null` si no hay impedimento evidente.
 */
export function unplayableReason(card: Card, game: ClientGameStateDTO): string | null {
  // SPEC §8.5.5: en POST_APPARITION solo puede jugarse la carta recuperada.
  if (game.turnSubPhase === 'POST_APPARITION' && card.id !== game.apparitionCardId) {
    return 'Tras Aparición solo puedes jugar la carta recuperada o terminar el turno.';
  }
  if (card.treatmentType === 'APPARITION' && game.decks.discardPileCount === 0) {
    return 'No hay cartas en el descarte para recuperar.';
  }
  if (isMutantCard(card) && game.me.body.some(isMutantSlot)) {
    return 'Ya tienes un Órgano Mutante.';
  }
  if (
    card.treatmentType === 'TRICK_OR_TREAT' &&
    game.opponents.every((o) => o.trickOrTreatCard !== null)
  ) {
    return 'Todos los rivales ya tienen Truco o Trato.';
  }
  return null;
}

/** ¿El rival es objetivo válido de la selección de jugador activa? (Error Médico, Segunda Opinión, Truco o Trato). */
export function isPlayerTargetable(interaction: Interaction, opponent: PublicOpponentDTO): boolean {
  if (interaction.kind !== 'TARGET_PLAYER') return false;
  if (isExcludedPlayer(interaction, opponent.playerId)) return false;
  // SPEC §8.5.1: Truco o Trato solo sobre un rival que aún no la tiene.
  if (interaction.card.treatmentType === 'TRICK_OR_TREAT') return opponent.trickOrTreatCard === null;
  return true;
}

function hasColor(body: OrganSlot[], color: Card['color'], exceptSlotId?: string): boolean {
  return body.some((s) => s.slotId !== exceptSlotId && s.organCard.color === color);
}

/** Jugador excluido por una redirección (no puede ser objetivo ni estar involucrado). */
export function isExcludedPlayer(interaction: Interaction, playerId: string): boolean {
  return 'excludedPlayerIds' in interaction && Boolean(interaction.excludedPlayerIds?.includes(playerId));
}

/** Resaltado de un OrganSlot según la interacción activa. */
export function computeSlotHighlight(
  interaction: Interaction,
  game: ClientGameStateDTO,
  ownerId: string,
  slot: OrganSlot,
): SlotHighlight {
  const isMine = ownerId === game.me.playerId;
  const immunized = slot.status === 'IMMUNIZED';
  const bionic = isBionicSlot(slot);

  if (interaction.kind !== 'IDLE' && interaction.kind !== 'DISCARD' && isExcludedPlayer(interaction, ownerId)) {
    return 'dim';
  }

  switch (interaction.kind) {
    case 'TARGET_SLOT': {
      const { card } = interaction;

      // QUARANTINE (SPEC §7.5.1): cualquier órgano INFECTADO, propio o rival.
      if (card.treatmentType === 'QUARANTINE') {
        return slot.status === 'INFECTED' ? 'valid' : 'dim';
      }
      // ÓRGANO MUTANTE (SPEC §8.4): cualquier órgano propio (de cualquier estado) a reemplazar.
      if (card.type === 'ORGAN') {
        return isMine && !game.me.body.some(isMutantSlot) ? 'valid' : 'dim';
      }
      // COLOR_THIEF (SPEC §8.5.6): órgano rival del color de la carta (incluso IMMUNIZED).
      if (card.treatmentType === 'COLOR_THIEF') {
        return !isMine &&
          slot.organCard.color === card.color &&
          !hasColor(game.me.body, slot.organCard.color)
          ? 'valid'
          : 'dim';
      }
      if (immunized) return 'dim';
      // BIONIC (SPEC §7.4.1): nunca es objetivo de VIRUS ni MEDICINE; sí de ORGAN_THIEF.
      if (bionic && (card.type === 'VIRUS' || card.type === 'MEDICINE')) return 'dim';

      if (card.type === 'MEDICINE') {
        // SPEC §8.5.1: solo quien lleva Truco o Trato puede medicar órganos de otros jugadores.
        if (!isMine && game.me.trickOrTreatCard === null) return 'dim';
        // SPEC §7.4.2: un órgano con virus EVOLVED solo admite medicinas EXPERIMENTAL.
        if (isEvolvedInfected(slot) && card.variant !== 'EXPERIMENTAL') return 'dim';
        // SPEC §4.1.3: un virus multicolor sobre mi órgano lo cura cualquier medicina.
        if (slot.status === 'INFECTED' && slot.modifiers[0]?.color === 'MULTICOLOR') return 'valid';
        return isColorCompatible(card.color, slot.organCard.color) ? 'valid' : 'dim';
      }
      if (card.type === 'VIRUS') {
        // SPEC §4.1.2: una vacuna multicolor es vulnerable a cualquier virus (propio o rival).
        if (slot.status === 'VACCINATED' && slot.modifiers[0]?.color === 'MULTICOLOR') {
          return 'valid';
        }
        return isColorCompatible(card.color, slot.organCard.color) ? 'valid' : 'dim';
      }
      if (card.treatmentType === 'ORGAN_THIEF') {
        return !isMine && !hasColor(game.me.body, slot.organCard.color) ? 'valid' : 'dim';
      }
      return 'dim';
    }

    case 'TRANSPLANT': {
      // ALIEN_TRANSPLANT (SPEC §8.5.2) admite órganos IMMUNIZED; TRANSPLANT no.
      const alien = interaction.card.treatmentType === 'ALIEN_TRANSPLANT';
      if (immunized && !alien) return 'dim';
      const { first } = interaction;
      if (!first) return 'valid';
      if (first.slotId === slot.slotId) return 'selected';
      if (ownerId === first.playerId) return 'dim';
      const firstSlot = bodyOf(game, first.playerId).find((s) => s.slotId === first.slotId);
      if (!firstSlot) return 'dim';
      // Tras el intercambio ninguno puede repetir color (SPEC §4.3.1).
      const firstOk = !hasColor(bodyOf(game, first.playerId), slot.organCard.color, first.slotId);
      const secondOk = !hasColor(bodyOf(game, ownerId), firstSlot.organCard.color, slot.slotId);
      return firstOk && secondOk ? 'valid' : 'dim';
    }

    case 'CONTAGION': {
      const usedFrom = new Set(interaction.transfers.map((t) => t.fromSlotId));
      const usedTo = new Set(interaction.transfers.map((t) => t.toSlotId));
      if (isMine) {
        if (slot.slotId === interaction.pendingFromSlotId) return 'selected';
        if (slot.status === 'INFECTED' && !usedFrom.has(slot.slotId)) return 'valid';
        return 'dim';
      }
      const fromSlot = game.me.body.find((s) => s.slotId === interaction.pendingFromSlotId);
      const virus = fromSlot ? getSlotVirus(fromSlot) : undefined;
      if (!virus) return 'dim';
      if (usedTo.has(slot.slotId) || bionic) return 'dim';
      return slot.status === 'HEALTHY' && isColorCompatible(virus.color, slot.organCard.color)
        ? 'valid'
        : 'dim';
    }

    case 'EXPERIMENT': {
      // FAILED_EXPERIMENT (SPEC §8.5.3): cualquier órgano INFECTED o VACCINATED, propio o rival.
      if (interaction.chosen?.slotId === slot.slotId) return 'selected';
      return slot.status === 'INFECTED' || slot.status === 'VACCINATED' ? 'valid' : 'dim';
    }

    default:
      return 'none';
  }
}

/** Texto guía mostrado mientras el jugador elige objetivos. */
export function promptFor(interaction: Interaction, game: ClientGameStateDTO): string | null {
  switch (interaction.kind) {
    case 'TARGET_SLOT': {
      const { card } = interaction;
      if (card.treatmentType === 'QUARANTINE') {
        return 'Elige cualquier órgano INFECTADO (tuyo o rival): su virus saldrá del juego.';
      }
      if (isMutantCard(card)) {
        return game.me.body.some(isMutantSlot)
          ? 'Ya tienes un Órgano Mutante.'
          : 'Elige uno de TUS órganos (de cualquier estado) para reemplazarlo por el Órgano Mutante.';
      }
      if (card.treatmentType === 'COLOR_THIEF') {
        return `Elige el órgano rival de color ${COLOR_STYLES[card.color].label.toLowerCase()} para robarlo (incluso inmunizado). No debes tener ya ese color.`;
      }
      if (card.type === 'MEDICINE') {
        if (game.me.trickOrTreatCard) {
          return 'Tienes Truco o Trato: puedes curar, vacunar o inmunizar un órgano compatible de OTRO jugador para pasársela.';
        }
        return card.variant === 'EXPERIMENTAL'
          ? 'Elige uno de TUS órganos: curará la infección o lo inmunizará al instante.'
          : 'Elige uno de TUS órganos para aplicar la medicina (los órganos con virus evolucionado exigen medicina experimental).';
      }
      if (card.type === 'VIRUS') {
        return 'Elige un órgano compatible (no inmunizado ni biónico) para infectarlo.';
      }
      return 'Elige el órgano de un rival que quieres robar.';
    }
    case 'TARGET_PLAYER':
      if (interaction.card.treatmentType === 'TRICK_OR_TREAT') {
        return 'Elige al rival que recibirá Truco o Trato (no puede ganar hasta pasarla curando a otro).';
      }
      return interaction.card.treatmentType === 'SECOND_OPINION'
        ? 'Elige al rival con quien intercambiarás tu mano.'
        : 'Elige al rival con quien intercambiarás tu cuerpo completo.';
    case 'TRANSPLANT': {
      const alien = interaction.card.treatmentType === 'ALIEN_TRANSPLANT';
      return interaction.first
        ? 'Paso 2/2: elige el segundo órgano (de otro jugador distinto).'
        : alien
          ? 'Paso 1/2: elige el primer órgano a intercambiar (los inmunizados sí valen).'
          : 'Paso 1/2: elige el primer órgano a intercambiar (no inmunizado).';
    }
    case 'EXPERIMENT':
      return interaction.chosen
        ? 'Elige cómo usar el Experimento Fallido sobre ese órgano.'
        : 'Elige cualquier órgano INFECTADO o VACUNADO (tuyo o rival).';
    case 'BODY_SWAP':
      return 'Elige el sentido de rotación de los cuerpos: horario (→) o antihorario (←).';
    case 'CONTAGION':
      return interaction.pendingFromSlotId
        ? 'Ahora elige un órgano rival SANO y compatible para pasarle el virus.'
        : 'Elige uno de tus órganos INFECTADOS para mover su virus.';
    default:
      return null;
  }
}

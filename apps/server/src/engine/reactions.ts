import type { Card, GameState, PlayCardTarget, ServerPlayer } from '@virus/shared';
import { involvedPlayerIds, isMutantCard, validatePlayTarget } from './validators';

/**
 * Consultas puras del sistema reactivo de HAZMAT_SUIT (SPEC §7.5.4).
 * No importan la máquina de estados: el flujo del turno vive en `stateMachine.ts`.
 */

export function isHazmat(card: Card): boolean {
  return card.type === 'TREATMENT' && card.treatmentType === 'HAZMAT_SUIT';
}

/** Tratamientos dirigidos que pueden ser bloqueados y redirigidos (todos salvo LATEX_GLOVE y BODY_SWAP). */
const TARGETED_TREATMENTS = new Set<string>([
  'ORGAN_THIEF',
  'TRANSPLANT',
  'CONTAGION',
  'MEDICAL_ERROR',
  'SECOND_OPINION',
  'TRICK_OR_TREAT',
  'ALIEN_TRANSPLANT',
  'COLOR_THIEF',
  'FAILED_EXPERIMENT',
]);

export function isTargetedAttack(card: Card): boolean {
  if (card.type === 'VIRUS') return true;
  return card.type === 'TREATMENT' && TARGETED_TREATMENTS.has(card.treatmentType ?? '');
}

/**
 * `MEDICINE` (normal o experimental) y `QUARANTINE`: no son ataques por sí mismas, pero si el
 * atacante porta `trickOrTreatCard` y las juega sobre un rival libre, transfieren la carta y ese
 * rival puede bloquearlas con HAZMAT_SUIT (SPEC §8.5.1).
 */
export function isTrickOrTreatTransferCard(card: Card): boolean {
  return (
    card.type === 'MEDICINE' || (card.type === 'TREATMENT' && card.treatmentType === 'QUARANTINE')
  );
}

export function isLatexGlove(card: Card): boolean {
  return card.type === 'TREATMENT' && card.treatmentType === 'LATEX_GLOVE';
}

/** BODY_SWAP afecta a todos los rivales: quien se protege con HAZMAT_SUIT queda fuera de la rotación. */
export function isBodySwap(card: Card): boolean {
  return card.type === 'TREATMENT' && card.treatmentType === 'BODY_SWAP';
}

/** Cartas que afectan a todos los rivales y no se redirigen (LATEX_GLOVE y BODY_SWAP). */
export function isGlobalEffect(card: Card): boolean {
  return isLatexGlove(card) || isBodySwap(card);
}

/** Rivales afectados por la jugada (sin el atacante, sin duplicados, en orden de mesa). */
export function affectedRivalIds(
  state: GameState,
  attackerId: string,
  card: Card,
  target: PlayCardTarget,
): string[] {
  if (isGlobalEffect(card)) {
    return state.players.filter((p) => p.playerId !== attackerId).map((p) => p.playerId);
  }
  if (isTrickOrTreatTransferCard(card)) {
    // SPEC §7.5.4 / §8.5.1: MEDICINE / QUARANTINE solo abren reacción si transfieren TRICK_OR_TREAT.
    const attacker = state.players.find((p) => p.playerId === attackerId);
    if (!attacker?.trickOrTreatCard || target === null || !('targetPlayerId' in target)) return [];
    const rival = state.players.find((p) => p.playerId === target.targetPlayerId);
    if (!rival || rival.playerId === attackerId || rival.trickOrTreatCard !== null) return [];
    return [rival.playerId];
  }
  if (!isTargetedAttack(card)) return [];
  const involved = new Set(involvedPlayerIds(card, target));
  return state.players
    .filter((p) => p.playerId !== attackerId && involved.has(p.playerId))
    .map((p) => p.playerId);
}

/**
 * Rivales afectados, conectados y con al menos un HAZMAT_SUIT en mano: los únicos que pueden
 * reaccionar. Un rival desconectado equivale a `useHazmat: false`, así que no abre ventana.
 */
export function findHazmatDefenders(
  state: GameState,
  attackerId: string,
  card: Card,
  target: PlayCardTarget,
): string[] {
  const affected = new Set(affectedRivalIds(state, attackerId, card, target));
  return state.players
    .filter((p) => affected.has(p.playerId) && p.isConnected && p.hand.some(isHazmat))
    .map((p) => p.playerId);
}

function playersExcluding(state: GameState, excluded: readonly string[]): ServerPlayer[] {
  return state.players.filter((p) => !excluded.includes(p.playerId));
}

/**
 * Enumera (en orden determinista de mesa) todos los objetivos válidos de `card` jugada por
 * `attackerId` que no involucren a `excludedPlayerIds`. Los jugadores excluidos no se consideran
 * candidatos (ni como dueños de órganos ni como parte de un par de trasplante). Las cartas sin
 * objetivo (p. ej. `OVERTIME`) devuelven `[null]` si la jugada es legal.
 */
function enumeratePlays(
  state: GameState,
  attackerId: string,
  card: Card,
  excludedPlayerIds: readonly string[],
): PlayCardTarget[] {
  const attacker = state.players.find((p) => p.playerId === attackerId);
  if (!attacker) return [];
  const candidates = playersExcluding(state, excludedPlayerIds);
  const valid: PlayCardTarget[] = [];
  const consider = (target: PlayCardTarget): void => {
    if (validatePlayTarget(state, attacker, card, target).ok) valid.push(target);
  };
  const eachSlot = (
    owners: readonly ServerPlayer[],
    fn: (p: ServerPlayer, slotId: string) => void,
  ): void => {
    for (const p of owners) for (const s of p.body) fn(p, s.slotId);
  };
  const eachPair = (fn: (a: ServerPlayer, b: ServerPlayer) => void): void => {
    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        fn(candidates[i] as ServerPlayer, candidates[j] as ServerPlayer);
      }
    }
  };

  if (card.type === 'ORGAN') {
    if (isMutantCard(card)) {
      eachSlot([attacker], (p, slotId) =>
        consider({ targetPlayerId: p.playerId, targetSlotId: slotId }),
      );
    } else {
      consider(null);
    }
  } else if (card.type === 'VIRUS') {
    eachSlot(candidates, (p, slotId) =>
      consider({ targetPlayerId: p.playerId, targetSlotId: slotId }),
    );
  } else if (card.type === 'MEDICINE') {
    // Solo el portador de TRICK_OR_TREAT puede medicar órganos ajenos (validators.ts).
    const owners = attacker.trickOrTreatCard ? candidates : [attacker];
    eachSlot(owners, (p, slotId) => consider({ targetPlayerId: p.playerId, targetSlotId: slotId }));
  } else {
    switch (card.treatmentType) {
      case 'ORGAN_THIEF':
      case 'COLOR_THIEF':
      case 'QUARANTINE':
        eachSlot(candidates, (p, slotId) =>
          consider({ targetPlayerId: p.playerId, targetSlotId: slotId }),
        );
        break;
      case 'MEDICAL_ERROR':
      case 'SECOND_OPINION':
      case 'TRICK_OR_TREAT':
        for (const p of candidates) consider({ targetPlayerId: p.playerId });
        break;
      case 'FAILED_EXPERIMENT':
        eachSlot(candidates, (p, slotId) => {
          consider({ targetPlayerId: p.playerId, targetSlotId: slotId, experimentMode: 'VIRUS' });
          consider({ targetPlayerId: p.playerId, targetSlotId: slotId, experimentMode: 'MEDICINE' });
        });
        break;
      case 'TRANSPLANT':
        eachPair((a, b) => {
          for (const sa of a.body) {
            for (const sb of b.body) {
              consider({
                firstPlayerId: a.playerId,
                firstSlotId: sa.slotId,
                secondPlayerId: b.playerId,
                secondSlotId: sb.slotId,
              });
            }
          }
        });
        break;
      case 'ALIEN_TRANSPLANT':
        eachPair((a, b) => {
          for (const sa of a.body) {
            for (const sb of b.body) {
              consider({
                sourcePlayerId: a.playerId,
                sourceSlotId: sa.slotId,
                targetPlayerId: b.playerId,
                targetSlotId: sb.slotId,
              });
            }
          }
        });
        break;
      case 'CONTAGION':
        for (const from of attacker.body) {
          for (const p of candidates) {
            if (p.playerId === attackerId) continue;
            for (const to of p.body) {
              consider({
                transfers: [{ fromSlotId: from.slotId, toPlayerId: p.playerId, toSlotId: to.slotId }],
              });
            }
          }
        }
        break;
      case 'BODY_SWAP':
        consider({ direction: 'CLOCKWISE' });
        consider({ direction: 'COUNTER_CLOCKWISE' });
        break;
      case 'LATEX_GLOVE':
      case 'OVERTIME':
      case 'APPARITION':
        consider(null);
        break;
      default:
        // HAZMAT_SUIT (solo reacción) y tratamientos desconocidos: sin jugadas.
        break;
    }
  }
  return valid;
}

/**
 * Objetivos válidos para redirigir una carta bloqueada por HAZMAT_SUIT sin involucrar a
 * `excludedPlayerIds` (SPEC §7.5.4). Orden determinista de mesa.
 */
export function enumerateRedirectTargets(
  state: GameState,
  attackerId: string,
  card: Card,
  excludedPlayerIds: readonly string[],
): PlayCardTarget[] {
  return enumeratePlays(state, attackerId, card, excludedPlayerIds);
}

/**
 * ¿Tiene `card` (en la mano de `playerId`) al menos una jugada legal en el estado actual?
 * Usado para decidir si `APPARITION` abre `POST_APPARITION` (SPEC §8.5.5).
 */
export function hasLegalPlay(state: GameState, playerId: string, card: Card): boolean {
  return enumeratePlays(state, playerId, card, []).length > 0;
}

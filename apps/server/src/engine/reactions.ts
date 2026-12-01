import type { Card, GameState, PlayCardTarget, ServerPlayer } from '@virus/shared';
import { involvedPlayerIds, validatePlayTarget } from './validators';

/**
 * Consultas puras del sistema reactivo de HAZMAT_SUIT (SPEC §7.5.4).
 * No importan la máquina de estados: el flujo del turno vive en `stateMachine.ts`.
 */

export function isHazmat(card: Card): boolean {
  return card.type === 'TREATMENT' && card.treatmentType === 'HAZMAT_SUIT';
}

/** Tratamientos dirigidos que pueden ser bloqueados y redirigidos (todos salvo LATEX_GLOVE). */
const TARGETED_TREATMENTS = new Set<string>([
  'ORGAN_THIEF',
  'TRANSPLANT',
  'CONTAGION',
  'MEDICAL_ERROR',
  'SECOND_OPINION',
]);

export function isTargetedAttack(card: Card): boolean {
  if (card.type === 'VIRUS') return true;
  return card.type === 'TREATMENT' && TARGETED_TREATMENTS.has(card.treatmentType ?? '');
}

export function isLatexGlove(card: Card): boolean {
  return card.type === 'TREATMENT' && card.treatmentType === 'LATEX_GLOVE';
}

/** Rivales afectados por la jugada (sin el atacante, sin duplicados, en orden de mesa). */
export function affectedRivalIds(
  state: GameState,
  attackerId: string,
  card: Card,
  target: PlayCardTarget,
): string[] {
  if (isLatexGlove(card)) {
    return state.players.filter((p) => p.playerId !== attackerId).map((p) => p.playerId);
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
 * Enumera (en orden determinista de mesa) todos los objetivos válidos para `card` que no
 * involucren a `excludedPlayerIds`. Para VIRUS los órganos del propio atacante cuentan; para
 * TRANSPLANT vale cualquier par de jugadores distintos no excluidos (el atacante incluido).
 */
export function enumerateRedirectTargets(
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

  if (card.type === 'VIRUS' || card.treatmentType === 'ORGAN_THIEF') {
    for (const p of candidates) {
      for (const s of p.body) consider({ targetPlayerId: p.playerId, targetSlotId: s.slotId });
    }
  } else if (card.treatmentType === 'MEDICAL_ERROR' || card.treatmentType === 'SECOND_OPINION') {
    for (const p of candidates) consider({ targetPlayerId: p.playerId });
  } else if (card.treatmentType === 'TRANSPLANT') {
    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        const a = candidates[i] as ServerPlayer;
        const b = candidates[j] as ServerPlayer;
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
      }
    }
  } else if (card.treatmentType === 'CONTAGION') {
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
  }
  return valid;
}

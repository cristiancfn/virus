import type { Card, CardColor, ExpansionId, TreatmentType } from './types';

/** Mazo base clásico (SPEC §2). */
export const DECK_SIZE = 68;
/** Cartas añadidas por la expansión VIRUS_2 (SPEC §7.3). */
export const VIRUS_2_EXPANSION_SIZE = 33;
/** Mazo base + VIRUS_2 (SPEC §7.1). */
export const VIRUS_2_DECK_SIZE = DECK_SIZE + VIRUS_2_EXPANSION_SIZE;
/** Cartas añadidas por la expansión HALLOWEEN (SPEC §8.3). */
export const HALLOWEEN_EXPANSION_SIZE = 12;
/** Mazo base + HALLOWEEN (SPEC §8.1). */
export const HALLOWEEN_DECK_SIZE = DECK_SIZE + HALLOWEEN_EXPANSION_SIZE;
/** Mazo base + VIRUS_2 + HALLOWEEN (SPEC §8.1). */
export const VIRUS_2_HALLOWEEN_DECK_SIZE =
  DECK_SIZE + VIRUS_2_EXPANSION_SIZE + HALLOWEEN_EXPANSION_SIZE;
export const HAND_SIZE = 3;
export const MAX_DISCARD_CARDS = 3;
export const LATEX_GLOVE_REFILL = 3;
/** Duración de la ventana de reacción de HAZMAT_SUIT (SPEC §7.5.4). */
export const HAZMAT_REACTION_TIMEOUT_MS = 12_000;

/** Cupo por defecto de una sala (SPEC §9.1). */
export const DEFAULT_MAX_PLAYERS = 6;
/** Tope máximo permitido de jugadores por sala (SPEC §9.1). */
export const MAX_PLAYERS = 12;
export const MAX_PLAYERS_LIMIT = MAX_PLAYERS;
export const MIN_PLAYERS = 2;
/** Con este número de jugadores (o más) el servidor activa el mazo doble (SPEC §9.1). */
export const DOUBLE_DECK_MIN_PLAYERS = 7;

export const DEFAULT_CONFIG = {
  minPlayers: MIN_PLAYERS,
  maxPlayers: DEFAULT_MAX_PLAYERS,
  organsToWin: 4,
  turnTimeoutSeconds: 45,
  deckMultiplier: 1,
} as const;

export const MIN_TURN_TIMEOUT_SECONDS = 15;
export const MAX_TURN_TIMEOUT_SECONDS = 120;

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

export const GC_INTERVAL_MS = 5 * 60 * 1000;
export const GC_ALL_DISCONNECTED_MS = 10 * 60 * 1000;
export const GC_IDLE_MS = 30 * 60 * 1000;

export const BASE_COLORS = ['RED', 'GREEN', 'BLUE', 'YELLOW'] as const;

const COLOR_NAMES: Record<Exclude<CardColor, 'NONE'>, string> = {
  RED: 'Rojo',
  GREEN: 'Verde',
  BLUE: 'Azul',
  YELLOW: 'Amarillo',
  MULTICOLOR: 'Multicolor',
  BIONIC: 'Biónico',
  ORANGE: 'Naranja',
};

const ORGAN_NAMES: Record<Exclude<CardColor, 'NONE'>, string> = {
  RED: 'Corazón',
  GREEN: 'Estómago',
  BLUE: 'Cerebro',
  YELLOW: 'Hueso',
  MULTICOLOR: 'Órgano Comodín',
  BIONIC: 'Órgano Biónico',
  ORANGE: 'Órgano Mutante',
};

export const TREATMENT_COMPOSITION: ReadonlyArray<{
  treatmentType: TreatmentType;
  name: string;
  count: number;
}> = [
    { treatmentType: 'TRANSPLANT', name: 'Trasplante', count: 3 },
    { treatmentType: 'ORGAN_THIEF', name: 'Ladrón de Órganos', count: 3 },
    { treatmentType: 'CONTAGION', name: 'Contagio', count: 2 },
    { treatmentType: 'LATEX_GLOVE', name: 'Guante de Látex', count: 1 },
    { treatmentType: 'MEDICAL_ERROR', name: 'Error Médico', count: 1 },
  ];

/** Tratamientos de la expansión VIRUS_2 (SPEC §7.3). */
export const VIRUS_2_TREATMENT_COMPOSITION: ReadonlyArray<{
  treatmentType: TreatmentType;
  name: string;
  count: number;
}> = [
    { treatmentType: 'HAZMAT_SUIT', name: 'Traje de Protección', count: 4 },
    { treatmentType: 'SECOND_OPINION', name: 'Segunda Opinión', count: 2 },
    { treatmentType: 'OVERTIME', name: 'Horas Extra', count: 2 },
    { treatmentType: 'QUARANTINE', name: 'Cuarentena', count: 4 },
  ];

/** Tratamientos incoloros de la expansión HALLOWEEN (SPEC §8.3); COLOR_THIEF se añade por color. */
export const HALLOWEEN_TREATMENT_COMPOSITION: ReadonlyArray<{
  treatmentType: TreatmentType;
  name: string;
  count: number;
}> = [
    { treatmentType: 'TRICK_OR_TREAT', name: 'Truco o Trato', count: 1 },
    { treatmentType: 'ALIEN_TRANSPLANT', name: 'Trasplante Alienígena', count: 2 },
    { treatmentType: 'FAILED_EXPERIMENT', name: 'Experimento Fallido', count: 2 },
    { treatmentType: 'BODY_SWAP', name: 'Cambio de Cuerpos', count: 1 },
    { treatmentType: 'APPARITION', name: 'Aparición', count: 1 },
  ];

/**
 * Genera el mazo ordenado (sin barajar) con ids únicos.
 * - Sin expansiones: exactamente 68 cartas (todas `variant: 'NORMAL'`).
 * - Con `'VIRUS_2'`: añade las 33 cartas de la expansión (101 en total).
 * - Con `'HALLOWEEN'`: añade las 12 cartas de la expansión (80 sola, 113 con `'VIRUS_2'`).
 * - Con `deckMultiplier === 2` (SPEC §9.2): concatena una segunda copia exacta con ids `<id>-d2`.
 * Determinista: el barajado (Fisher-Yates) es responsabilidad del motor.
 */
  export function createDeck(
    expansions: readonly ExpansionId[] = [],
    deckMultiplier: 1 | 2 = 1,
  ): Card[] {
    const cards: Card[] = [];
    let seq = 0;
    const push = (card: Omit<Card, 'id'>, prefix: string): void => {
      seq += 1;
      cards.push({ id: `${prefix}-${String(seq).padStart(2, '0')}`, ...card });
    };

    // ORGAN: 5 de cada color base + 1 multicolor = 21
    for (const color of BASE_COLORS) {
      for (let i = 0; i < 5; i++) {
        push(
          {
            type: 'ORGAN',
            color,
            variant: 'NORMAL',
            treatmentType: null,
            name: `Órgano ${ORGAN_NAMES[color]}`,
          },
          `organ-${color.toLowerCase()}`,
        );
      }
    }
    push(
      {
        type: 'ORGAN',
        color: 'MULTICOLOR',
        variant: 'NORMAL',
        treatmentType: null,
        name: ORGAN_NAMES.MULTICOLOR,
      },
      'organ-multicolor',
    );

    // VIRUS: 4 de cada color base + 1 multicolor = 17
    for (const color of BASE_COLORS) {
      for (let i = 0; i < 4; i++) {
        push(
          {
            type: 'VIRUS',
            color,
            variant: 'NORMAL',
            treatmentType: null,
            name: `Virus ${COLOR_NAMES[color]}`,
          },
          `virus-${color.toLowerCase()}`,
        );
      }
    }
    push(
      {
        type: 'VIRUS',
        color: 'MULTICOLOR',
        variant: 'NORMAL',
        treatmentType: null,
        name: 'Virus Multicolor',
      },
      'virus-multicolor',
    );

    // MEDICINE: 4 de cada uno de los 5 colores = 20
    for (const color of [...BASE_COLORS, 'MULTICOLOR'] as const) {
      for (let i = 0; i < 4; i++) {
        push(
          {
            type: 'MEDICINE',
            color,
            variant: 'NORMAL',
            treatmentType: null,
            name: `Medicina ${COLOR_NAMES[color]}`,
          },
          `medicine-${color.toLowerCase()}`,
        );
      }
    }

    // TREATMENT: 3 + 3 + 2 + 1 + 1 = 10
    for (const t of TREATMENT_COMPOSITION) {
      for (let i = 0; i < t.count; i++) {
        push(
          {
            type: 'TREATMENT',
            color: 'NONE',
            variant: 'NORMAL',
            treatmentType: t.treatmentType,
            name: t.name,
          },
          `treatment-${t.treatmentType.toLowerCase()}`,
        );
      }
    }

    if (cards.length !== DECK_SIZE) {
      throw new Error(`Deck invariant violated: expected ${DECK_SIZE}, got ${cards.length}`);
    }

    if (expansions.includes('VIRUS_2')) {
      // ORGAN: 1 de cada color base (NORMAL) + 1 biónico = 5
      for (const color of BASE_COLORS) {
        push(
          {
            type: 'ORGAN',
            color,
            variant: 'NORMAL',
            treatmentType: null,
            name: `Órgano ${ORGAN_NAMES[color]}`,
          },
          `v2-organ-${color.toLowerCase()}`,
        );
      }
      push(
        {
          type: 'ORGAN',
          color: 'BIONIC',
          variant: 'BIONIC',
          treatmentType: null,
          name: ORGAN_NAMES.BIONIC,
        },
        'v2-organ-bionic',
      );

      // VIRUS EVOLVED: 2 de cada color base + 1 multicolor = 9
      for (const color of BASE_COLORS) {
        for (let i = 0; i < 2; i++) {
          push(
            {
              type: 'VIRUS',
              color,
              variant: 'EVOLVED',
              treatmentType: null,
              name: `Virus Evolucionado ${COLOR_NAMES[color]}`,
            },
            `v2-virus-${color.toLowerCase()}`,
          );
        }
      }
      push(
        {
          type: 'VIRUS',
          color: 'MULTICOLOR',
          variant: 'EVOLVED',
          treatmentType: null,
          name: 'Virus Evolucionado Multicolor',
        },
        'v2-virus-multicolor',
      );

      // MEDICINE EXPERIMENTAL: 1 de cada color base + 3 multicolor = 7
      for (const color of BASE_COLORS) {
        push(
          {
            type: 'MEDICINE',
            color,
            variant: 'EXPERIMENTAL',
            treatmentType: null,
            name: `Medicina Experimental ${COLOR_NAMES[color]}`,
          },
          `v2-medicine-${color.toLowerCase()}`,
        );
      }
      for (let i = 0; i < 3; i++) {
        push(
          {
            type: 'MEDICINE',
            color: 'MULTICOLOR',
            variant: 'EXPERIMENTAL',
            treatmentType: null,
            name: 'Medicina Experimental Multicolor',
          },
          'v2-medicine-multicolor',
        );
      }

      // TREATMENT: 4 + 2 + 2 + 4 = 12
      for (const t of VIRUS_2_TREATMENT_COMPOSITION) {
        for (let i = 0; i < t.count; i++) {
          push(
            {
              type: 'TREATMENT',
              color: 'NONE',
              variant: 'NORMAL',
              treatmentType: t.treatmentType,
              name: t.name,
            },
            `v2-treatment-${t.treatmentType.toLowerCase()}`,
          );
        }
      }

      if (cards.length !== VIRUS_2_DECK_SIZE) {
        throw new Error(
          `Deck invariant violated: expected ${VIRUS_2_DECK_SIZE}, got ${cards.length}`,
        );
      }
    }

    if (expansions.includes('HALLOWEEN')) {
      // ORGAN MUTANT: 1
      push(
        {
          type: 'ORGAN',
          color: 'ORANGE',
          variant: 'MUTANT',
          treatmentType: null,
          name: ORGAN_NAMES.ORANGE,
        },
        'hw-organ-mutant',
      );

      // TREATMENT incoloro: 1 + 2 + 2 + 1 + 1 = 7
      for (const t of HALLOWEEN_TREATMENT_COMPOSITION) {
        for (let i = 0; i < t.count; i++) {
          push(
            {
              type: 'TREATMENT',
              color: 'NONE',
              variant: 'NORMAL',
              treatmentType: t.treatmentType,
              name: t.name,
            },
            `hw-treatment-${t.treatmentType.toLowerCase()}`,
          );
        }
      }

      // COLOR_THIEF: 1 de cada color básico = 4
      for (const color of BASE_COLORS) {
        push(
          {
            type: 'TREATMENT',
            color,
            variant: 'NORMAL',
            treatmentType: 'COLOR_THIEF',
            name: `Ladrones de Colores ${COLOR_NAMES[color]}`,
          },
          `hw-treatment-color_thief-${color.toLowerCase()}`,
        );
      }

      const expected = expansions.includes('VIRUS_2')
        ? VIRUS_2_HALLOWEEN_DECK_SIZE
        : HALLOWEEN_DECK_SIZE;
      if (cards.length !== expected) {
        throw new Error(`Deck invariant violated: expected ${expected}, got ${cards.length}`);
      }
    }

    if (deckMultiplier === 2) {
      const copy = cards.map((card) => ({ ...card, id: `${card.id}-d2` }));
      return [...cards, ...copy];
    }

    return cards;
  }

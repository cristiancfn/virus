import {
  ArrowLeftRight,
  Bean,
  Biohazard,
  Bone,
  Brain,
  Bug,
  Candy,
  Cpu,
  Crosshair,
  Flame,
  FlaskConical,
  Ghost,
  Hand,
  Heart,
  Hourglass,
  Lock,
  Palette,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Siren,
  Skull,
  Sparkles,
  Stethoscope,
  Syringe,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type {
  ActionLog,
  Card,
  CardColor,
  CardType,
  CardVariant,
  ClientGameStateDTO,
  OrganSlot,
  OrganStatus,
  TreatmentType,
} from '@virus/shared';

// ---------------------------------------------------------------------------
// Colores / órganos
// ---------------------------------------------------------------------------

export interface ColorStyle {
  /** Nombre del color en español. */
  label: string;
  /** Nombre del órgano asociado. */
  organName: string;
  Icon: LucideIcon;
  /** Clases del marco + fondo de la carta (cara). */
  face: string;
  /** Clases de texto de acento. */
  text: string;
  /** Clases de chip/etiqueta. */
  chip: string;
  /** Color de resplandor (box-shadow) como valor CSS. */
  glow: string;
}

export const COLOR_STYLES: Record<CardColor, ColorStyle> = {
  RED: {
    label: 'Rojo',
    organName: 'Corazón',
    Icon: Heart,
    face: 'border-rose-400/70 bg-linear-to-br from-rose-500/45 via-rose-900/60 to-ink-950',
    text: 'text-rose-300',
    chip: 'bg-rose-500/20 text-rose-200 border-rose-400/40',
    glow: 'hsl(350 90% 60% / 0.55)',
  },
  GREEN: {
    label: 'Verde',
    organName: 'Estómago',
    Icon: Bean,
    face: 'border-emerald-400/70 bg-linear-to-br from-emerald-500/45 via-emerald-900/60 to-ink-950',
    text: 'text-emerald-300',
    chip: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
    glow: 'hsl(152 90% 55% / 0.55)',
  },
  BLUE: {
    label: 'Azul',
    organName: 'Cerebro',
    Icon: Brain,
    face: 'border-sky-400/70 bg-linear-to-br from-sky-500/45 via-sky-900/60 to-ink-950',
    text: 'text-sky-300',
    chip: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
    glow: 'hsl(200 95% 60% / 0.55)',
  },
  YELLOW: {
    label: 'Amarillo',
    organName: 'Hueso',
    Icon: Bone,
    face: 'border-amber-300/70 bg-linear-to-br from-amber-400/45 via-amber-900/55 to-ink-950',
    text: 'text-amber-200',
    chip: 'bg-amber-400/20 text-amber-100 border-amber-300/40',
    glow: 'hsl(45 95% 58% / 0.55)',
  },
  MULTICOLOR: {
    label: 'Multicolor',
    organName: 'Comodín',
    Icon: Sparkles,
    face: 'border-white/50 bg-rainbow-soft',
    text: 'text-white',
    chip: 'bg-rainbow-soft text-white border-white/40',
    glow: 'hsl(290 90% 65% / 0.55)',
  },
  BIONIC: {
    label: 'Biónico',
    organName: 'Biónico',
    Icon: Cpu,
    face: 'border-cyan-300/80 bg-linear-to-br from-slate-300/35 via-cyan-900/55 to-slate-950',
    text: 'text-cyan-200',
    chip: 'bg-cyan-400/20 text-cyan-100 border-cyan-300/50',
    glow: 'hsl(187 95% 62% / 0.6)',
  },
  ORANGE: {
    label: 'Naranja',
    organName: 'Mutante',
    Icon: Flame,
    face: 'border-orange-400/80 bg-linear-to-br from-orange-500/55 via-orange-900/60 to-ink-950',
    text: 'text-orange-300',
    chip: 'bg-orange-500/20 text-orange-200 border-orange-400/40',
    glow: 'hsl(28 95% 58% / 0.55)',
  },
  NONE: {
    label: 'Tratamiento',
    organName: 'Tratamiento',
    Icon: Syringe,
    face: 'border-fuchsia-400/70 bg-linear-to-br from-fuchsia-500/40 via-purple-900/60 to-ink-950',
    text: 'text-fuchsia-300',
    chip: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/40',
    glow: 'hsl(290 90% 62% / 0.55)',
  },
};

export const ORGAN_FULL_NAMES: Record<Exclude<CardColor, 'NONE'>, string> = {
  RED: 'Corazón',
  GREEN: 'Estómago',
  BLUE: 'Cerebro',
  YELLOW: 'Hueso',
  MULTICOLOR: 'Órgano Comodín',
  BIONIC: 'Órgano Biónico',
  ORANGE: 'Órgano Mutante',
};

// ---------------------------------------------------------------------------
// Variantes de VIRUS_2 (SPEC §7.2 / §7.4)
// ---------------------------------------------------------------------------

export interface VariantMeta {
  /** Etiqueta corta con la regla clave. */
  label: string;
  /** Nombre corto para chips compactos. */
  short: string;
  Icon: LucideIcon;
  /** Clases de chip/insignia. */
  badge: string;
  /** Clases de anillo/borde distintivo para la carta. */
  ring: string;
}

export const VARIANT_META: Record<Exclude<CardVariant, 'NORMAL'>, VariantMeta> = {
  BIONIC: {
    label: 'Órgano Biónico (Inmune a virus)',
    short: 'Biónico',
    Icon: Cpu,
    badge: 'bg-cyan-400/20 text-cyan-100 border-cyan-300/60',
    ring: 'outline-2 -outline-offset-3 outline outline-cyan-300/70',
  },
  EVOLVED: {
    label: 'Evolucionado (Solo medicina experimental)',
    short: 'Evolucionado',
    Icon: Zap,
    badge: 'bg-lime-400/20 text-lime-100 border-lime-300/60',
    ring: 'outline-2 -outline-offset-3 outline outline-lime-300/70',
  },
  EXPERIMENTAL: {
    label: 'Experimental (Inmuniza al instante)',
    short: 'Experimental',
    Icon: FlaskConical,
    badge: 'bg-amber-300/20 text-amber-100 border-amber-200/60',
    ring: 'outline-2 -outline-offset-3 outline outline-amber-200/80',
  },
  MUTANT: {
    label: 'Órgano Mutante (Solo multicolor/tratamientos)',
    short: 'Mutante',
    Icon: Flame,
    badge: 'bg-orange-400/20 text-orange-100 border-orange-300/60',
    ring: 'outline-2 -outline-offset-3 outline outline-orange-300/70',
  },
};

/** Metadatos de variante de una carta, o `null` si es una carta clásica (`NORMAL`). */
export function variantMetaOf(card: Card): VariantMeta | null {
  if (card.variant === 'NORMAL') return card.color === 'BIONIC' ? VARIANT_META.BIONIC : null;
  return VARIANT_META[card.variant];
}

/** Órgano Mutante de HALLOWEEN (SPEC §8.4): `variant: 'MUTANT'` / color `ORANGE`. */
export function isMutantCard(card: Card): boolean {
  return card.type === 'ORGAN' && (card.variant === 'MUTANT' || card.color === 'ORANGE');
}

export function isMutantSlot(slot: OrganSlot): boolean {
  return isMutantCard(slot.organCard);
}

/** Tratamientos de la expansión HALLOWEEN (SPEC §8.5). */
export const HALLOWEEN_TREATMENTS: ReadonlySet<TreatmentType> = new Set<TreatmentType>([
  'TRICK_OR_TREAT',
  'ALIEN_TRANSPLANT',
  'FAILED_EXPERIMENT',
  'BODY_SWAP',
  'APPARITION',
  'COLOR_THIEF',
]);

/** Carta de HALLOWEEN (Órgano Mutante o uno de sus 6 tratamientos): recibe un acabado naranja/calabaza. */
export function isHalloweenCard(card: Card): boolean {
  return (
    isMutantCard(card) || (card.treatmentType !== null && HALLOWEEN_TREATMENTS.has(card.treatmentType))
  );
}

/** Órgano biónico: inmune a VIRUS/MEDICINE/CONTAGION (SPEC §7.4.1). */
export function isBionicSlot(slot: OrganSlot): boolean {
  return slot.organCard.color === 'BIONIC' || slot.organCard.variant === 'BIONIC';
}

/** Órgano infectado por un Virus Evolucionado: solo lo cura una Medicina Experimental (SPEC §7.4.2). */
export function isEvolvedInfected(slot: OrganSlot): boolean {
  return slot.status === 'INFECTED' && slot.modifiers[0]?.variant === 'EVOLVED';
}

// ---------------------------------------------------------------------------
// Tipos de carta y tratamientos
// ---------------------------------------------------------------------------

export const CARD_TYPE_META: Record<CardType, { label: string; Icon: LucideIcon }> = {
  ORGAN: { label: 'Órgano', Icon: Heart },
  VIRUS: { label: 'Virus', Icon: Biohazard },
  MEDICINE: { label: 'Medicina', Icon: Syringe },
  TREATMENT: { label: 'Tratamiento', Icon: Syringe },
};

export const TREATMENT_META: Record<
  TreatmentType,
  { name: string; description: string; Icon: LucideIcon }
> = {
  TRANSPLANT: {
    name: 'Trasplante',
    description: 'Intercambia dos órganos de jugadores distintos.',
    Icon: ArrowLeftRight,
  },
  ORGAN_THIEF: {
    name: 'Ladrón de Órganos',
    description: 'Roba un órgano de un rival para tu cuerpo.',
    Icon: Crosshair,
  },
  CONTAGION: {
    name: 'Contagio',
    description: 'Pasa tus virus a órganos sanos rivales.',
    Icon: Bug,
  },
  LATEX_GLOVE: {
    name: 'Guante de Látex',
    description: 'Todos los demás descartan su mano.',
    Icon: Hand,
  },
  MEDICAL_ERROR: {
    name: 'Error Médico',
    description: 'Intercambia tu cuerpo entero con un rival.',
    Icon: Shuffle,
  },
  HAZMAT_SUIT: {
    name: 'Traje de Protección',
    description: 'Solo como reacción: te protege de una carta que te ataca.',
    Icon: ShieldAlert,
  },
  SECOND_OPINION: {
    name: 'Segunda Opinión',
    description: 'Intercambia tu mano con la de un rival.',
    Icon: Stethoscope,
  },
  OVERTIME: {
    name: 'Horas Extra',
    description: 'Juega hasta 2 cartas más este turno sin robar.',
    Icon: Hourglass,
  },
  QUARANTINE: {
    name: 'Cuarentena',
    description: 'Retira de un órgano infectado su virus y lo saca del juego.',
    Icon: Siren,
  },
  TRICK_OR_TREAT: {
    name: 'Truco o Trato',
    description: 'Pónsela a un rival: no puede ganar hasta que cure, vacune o inmunice un órgano ajeno.',
    Icon: Candy,
  },
  ALIEN_TRANSPLANT: {
    name: 'Trasplante Alienígena',
    description: 'Intercambia dos órganos de jugadores distintos, incluso inmunizados.',
    Icon: Rocket,
  },
  FAILED_EXPERIMENT: {
    name: 'Experimento Fallido',
    description: 'Sobre órgano infectado o vacunado: úsalo como Virus o como Medicina.',
    Icon: FlaskConical,
  },
  BODY_SWAP: {
    name: 'Cambio de Cuerpos',
    description: 'Todos los cuerpos rotan un puesto, en sentido horario o antihorario.',
    Icon: RefreshCw,
  },
  APPARITION: {
    name: 'Aparición',
    description: 'Recupera la última carta del descarte y juégala si puedes.',
    Icon: Ghost,
  },
  COLOR_THIEF: {
    name: 'Ladrones de Colores',
    description: 'Roba el órgano rival de este color, incluso si está inmunizado.',
    Icon: Palette,
  },
};

// ---------------------------------------------------------------------------
// Estados de órgano
// ---------------------------------------------------------------------------

export const STATUS_META: Record<
  OrganStatus,
  { label: string; Icon: LucideIcon; badge: string }
> = {
  HEALTHY: {
    label: 'Sano',
    Icon: Heart,
    badge: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50',
  },
  INFECTED: {
    label: 'Infectado',
    Icon: Skull,
    badge: 'bg-lime-400/20 text-lime-200 border-lime-300/60',
  },
  VACCINATED: {
    label: 'Vacunado',
    Icon: ShieldCheck,
    badge: 'bg-sky-500/20 text-sky-200 border-sky-400/50',
  },
  IMMUNIZED: {
    label: 'Inmunizado',
    Icon: Lock,
    badge: 'bg-amber-400/20 text-amber-100 border-amber-300/60',
  },
};


// ---------------------------------------------------------------------------
// Utilidades de reglas (SOLO para resaltar opciones; el servidor es la autoridad)
// ---------------------------------------------------------------------------

/** SPEC §4.1: compatibilidad de color modificador ↔ órgano. */
export function isColorCompatible(modifierColor: CardColor, organColor: CardColor): boolean {
  return (
    modifierColor === organColor || modifierColor === 'MULTICOLOR' || organColor === 'MULTICOLOR'
  );
}

/** SPEC §1: órgano sano = HEALTHY | VACCINATED | IMMUNIZED. */
export function isHealthyForWin(slot: OrganSlot): boolean {
  return slot.status !== 'INFECTED';
}

export function countWinningOrgans(body: OrganSlot[]): number {
  return body.filter(isHealthyForWin).length;
}

/** Primer virus apilado en el órgano (si está infectado). */
export function getSlotVirus(slot: OrganSlot): Card | undefined {
  return slot.modifiers.find((m) => m.type === 'VIRUS');
}


// ---------------------------------------------------------------------------
// Texto del feed de última jugada
// ---------------------------------------------------------------------------

const TYPE_FROM_PREFIX: Record<string, CardType> = {
  organ: 'ORGAN',
  virus: 'VIRUS',
  medicine: 'MEDICINE',
};

const TREATMENT_FROM_PREFIX: Record<string, TreatmentType> = {
  transplant: 'TRANSPLANT',
  organ_thief: 'ORGAN_THIEF',
  contagion: 'CONTAGION',
  latex_glove: 'LATEX_GLOVE',
  medical_error: 'MEDICAL_ERROR',
  hazmat_suit: 'HAZMAT_SUIT',
  second_opinion: 'SECOND_OPINION',
  overtime: 'OVERTIME',
  quarantine: 'QUARANTINE',
  trick_or_treat: 'TRICK_OR_TREAT',
  alien_transplant: 'ALIEN_TRANSPLANT',
  failed_experiment: 'FAILED_EXPERIMENT',
  body_swap: 'BODY_SWAP',
  apparition: 'APPARITION',
  color_thief: 'COLOR_THIEF',
};

/** Todas las cartas visibles para el jugador (para resolver ids → nombre). */
function knownCards(game: ClientGameStateDTO): Card[] {
  const cards: Card[] = [...game.me.hand, ...game.decks.quarantinePile];
  if (game.decks.topDiscardCard) cards.push(game.decks.topDiscardCard);
  if (game.me.trickOrTreatCard) cards.push(game.me.trickOrTreatCard);
  for (const o of game.opponents) if (o.trickOrTreatCard) cards.push(o.trickOrTreatCard);
  if (game.pendingReaction) cards.push(game.pendingReaction.attackCard);
  if (game.pendingRedirect) cards.push(game.pendingRedirect.card);
  const bodies = [game.me.body, ...game.opponents.map((o) => o.body)];
  for (const body of bodies) {
    for (const slot of body) cards.push(slot.organCard, ...slot.modifiers);
  }
  return cards;
}

/**
 * Descompone un id del mazo (`organ-red-03`, `v2-virus-red-45`, `v2-treatment-hazmat_suit-90`,
 * `hw-organ-mutant-101`, `hw-treatment-color_thief-red-110`). En mazo doble (SPEC §9.2) la segunda
 * copia agrega el sufijo `-d2` (`organ-red-03-d2`, `hw-organ-mutant-101-d2`), que se ignora aquí.
 */
function parseCardId(cardId: string): { isV2: boolean; kind: string; sub: string } {
  const parts = cardId.replace(/-d2$/, '').split('-');
  const isV2 = parts[0] === 'v2';
  const isExpansion = isV2 || parts[0] === 'hw';
  const rest = isExpansion ? parts.slice(1) : parts;
  return { isV2, kind: rest[0] ?? '', sub: rest[1] ?? '' };
}

/** Tipo de tratamiento de una carta a partir de su id (visible o reconstruido por prefijo). */
export function treatmentOfId(cardId: string, game: ClientGameStateDTO): TreatmentType | null {
  const known = knownCards(game).find((c) => c.id === cardId);
  if (known) return known.treatmentType;
  const { kind, sub } = parseCardId(cardId);
  return kind === 'treatment' ? (TREATMENT_FROM_PREFIX[sub] ?? null) : null;
}

/**
 * Los ids del mazo tienen forma `organ-red-03`, `virus-multicolor-62`, `treatment-organ_thief-65`
 * (y con prefijo `v2-` en la expansión). Si la carta no está visible, se reconstruye el nombre
 * a partir del prefijo del id.
 */
export function cardNameFromId(cardId: string, game: ClientGameStateDTO): string {
  const known = knownCards(game).find((c) => c.id === cardId);
  if (known) return known.name;

  const { isV2, kind, sub } = parseCardId(cardId);
  const treatment = kind === 'treatment' ? TREATMENT_FROM_PREFIX[sub] : undefined;
  if (treatment) return TREATMENT_META[treatment].name;
  if (kind === 'organ' && sub === 'mutant') return ORGAN_FULL_NAMES.ORANGE;

  const type = TYPE_FROM_PREFIX[kind];
  const color = sub.toUpperCase() as CardColor;
  const style = COLOR_STYLES[color];
  if (type && style) {
    if (type === 'ORGAN') {
      return color === 'MULTICOLOR' || color === 'BIONIC'
        ? ORGAN_FULL_NAMES[color]
        : `Órgano ${style.organName}`;
    }
    if (isV2 && type === 'VIRUS') return `Virus Evolucionado ${style.label}`;
    if (isV2 && type === 'MEDICINE') return `Medicina Experimental ${style.label}`;
    return `${CARD_TYPE_META[type].label} ${style.label}`;
  }
  return 'una carta';
}

/** ¿La carta (visible o reconstruida desde su id) es el Órgano Mutante? */
function isMutantId(cardId: string, game: ClientGameStateDTO): boolean {
  const known = knownCards(game).find((c) => c.id === cardId);
  if (known) return isMutantCard(known);
  const { kind, sub } = parseCardId(cardId);
  return kind === 'organ' && sub === 'mutant';
}

export function nicknameOf(game: ClientGameStateDTO, playerId: string): string {
  if (game.me.playerId === playerId) return game.me.nickname;
  return game.opponents.find((o) => o.playerId === playerId)?.nickname ?? 'Un jugador';
}

function whoLabel(game: ClientGameStateDTO, playerId: string): string {
  return playerId === game.me.playerId ? 'ti' : nicknameOf(game, playerId);
}

/** Traduce `lastActionLog` a un mensaje legible en español. */
export function describeLastAction(game: ClientGameStateDTO, log: ActionLog): string {
  const actor = log.actorId === game.me.playerId ? 'Tú' : nicknameOf(game, log.actorId);
  const isYou = log.actorId === game.me.playerId;
  const cardName = log.cardPlayed ? cardNameFromId(log.cardPlayed, game) : null;

  switch (log.actionType) {
    case 'PLAY_CARD': {
      const verb = isYou ? 'jugaste' : 'jugó';
      const uniqueTargets = (log.targets ?? []).filter((id, i, arr) => arr.indexOf(id) === i);
      const targets = uniqueTargets.map((id) => whoLabel(game, id));
      const suffix = targets.length ? ` sobre ${targets.join(' y ')}` : '';
      const treatment = log.cardPlayed ? treatmentOfId(log.cardPlayed, game) : null;

      switch (treatment) {
        case 'HAZMAT_SUIT':
          return `🛡 ${isYou ? 'Usaste' : `${actor} usó`} el Traje de Protección${suffix}.`;
        case 'QUARANTINE':
          return `🚨 ${actor} ${verb} Cuarentena${suffix}: el virus fue enviado a la zona de cuarentena.`;
        case 'SECOND_OPINION':
          return `🩺 ${actor} ${verb} Segunda Opinión${
            targets.length ? ` e intercambió su mano con ${targets.join(' y ')}` : ''
          }.`;
        case 'OVERTIME':
          return `⏳ ${actor} ${verb} Horas Extra: ¡jugadas extra este turno!`;
        case 'TRICK_OR_TREAT':
          return `🎃 ${actor} ${verb} Truco o Trato${suffix}: no podrá ganar hasta que cure, vacune o inmunice un órgano de otro jugador.`;
        case 'ALIEN_TRANSPLANT':
          return `👽 ${actor} ${verb} Trasplante Alienígena${
            targets.length ? ` entre ${targets.join(' y ')}` : ''
          }: ¡se intercambiaron dos órganos, incluso inmunizados!`;
        case 'FAILED_EXPERIMENT':
          return `🧪 ${actor} ${verb} Experimento Fallido${suffix}.`;
        case 'BODY_SWAP':
          return `🔄 ${actor} ${verb} Cambio de Cuerpos: ¡todos los cuerpos rotaron de lugar!`;
        case 'APPARITION':
          return `👻 ${actor} ${verb} Aparición y recuperó la última carta del descarte.`;
        case 'COLOR_THIEF':
          return `🎨 ${actor} ${verb} ${cardName ?? 'Ladrones de Colores'}${suffix}: ¡robó un órgano de ese color!`;
        default:
          if (log.cardPlayed && isMutantId(log.cardPlayed, game)) {
            return `🔥 ${actor} ${verb} el Órgano Mutante y reemplazó uno de ${isYou ? 'tus' : 'sus'} órganos.`;
          }
          return `${actor} ${verb} ${cardName ?? 'una carta'}${suffix}.`;
      }
    }
    case 'DISCARD':
      return isYou ? 'Tú descartaste cartas de tu mano.' : `${actor} descartó cartas de su mano.`;
    case 'END_TURN':
      return isYou ? 'Tú terminaste tu turno.' : `${actor} terminó su turno.`;
    case 'AUTO_PASS':
      return `⏱ Auto-Pass: a ${isYou ? 'ti' : nicknameOf(game, log.actorId)} se le acabó el tiempo${
        cardName ? ` y se descartó ${cardName}` : ''
      }.`;
    case 'LATEX_GLOVE_SKIP':
      return `🧤 ${isYou ? 'Tu turno fue saltado' : `Turno de ${nicknameOf(game, log.actorId)} saltado`} por el Guante de Látex.`;
    default:
      return '';
  }
}

/**
 * Texto prioritario del feed mientras hay una ventana de reacción o una redirección en curso
 * (SPEC §7.5.4). Devuelve `null` si no aplica.
 */
export function describeReactionState(game: ClientGameStateDTO): string | null {
  const reaction = game.pendingReaction;
  if (reaction) {
    const attackerIsMe = reaction.attackerId === game.me.playerId;
    const attacker = attackerIsMe ? 'Tú' : nicknameOf(game, reaction.attackerId);
    const verb = attackerIsMe ? 'jugaste' : 'jugó';
    const cardName = cardNameFromId(reaction.attackCard.id, game);
    return reaction.canReact
      ? `🛡 ${attacker} ${verb} ${cardName} contra ti: ¿usas el Traje de Protección?`
      : `⏳ ${attacker} ${verb} ${cardName}. Esperando posible respuesta con Traje de Protección…`;
  }
  const redirect = game.pendingRedirect;
  if (redirect && game.turnSubPhase === 'MUST_REDIRECT') {
    const excluded = redirect.excludedPlayerIds.map((id) => whoLabel(game, id)).join(' y ');
    return `🛡 ¡Traje de Protección activado${excluded ? ` por ${excluded}` : ''}! ${
      game.turnState.isMyTurn ? 'Elige' : `${nicknameOf(game, game.turnState.currentPlayerId)} elige`
    } un nuevo objetivo para ${cardNameFromId(redirect.card.id, game)}.`;
  }
  return null;
}

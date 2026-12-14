import { AnimatePresence, motion } from 'framer-motion';
import { Check, Crown, Flag, Ghost, Hourglass, Stethoscope, Trash2, X } from 'lucide-react';
import type { Card, ClientGameStateDTO, OrganSlot } from '@virus/shared';
import { CardView } from './CardView';
import { OrganSlotView } from './OrganSlotView';
import type { SlotHighlight } from './OrganSlotView';
import { TrickOrTreatBadge } from './TrickOrTreatBadge';
import { countWinningOrgans } from './cardMeta';
import { unplayableReason } from './interaction';
import type { Interaction } from './interaction';

const ORGANS_TO_WIN = 4;

interface PlayerZoneProps {
  game: ClientGameStateDTO;
  interaction: Interaction;
  onHandCardClick: (card: Card) => void;
  onToggleDiscardMode: () => void;
  onConfirmDiscard: () => void;
  onEndTurn: () => void;
  getSlotHighlight: (ownerId: string, slot: OrganSlot) => SlotHighlight;
  onSlotClick: (ownerId: string, slot: OrganSlot) => void;
}

export function PlayerZone({
  game,
  interaction,
  onHandCardClick,
  onToggleDiscardMode,
  onConfirmDiscard,
  onEndTurn,
  getSlotHighlight,
  onSlotClick,
}: PlayerZoneProps) {
  const { me, turnState } = game;
  const isMyTurn = turnState.isMyTurn;
  // Las cartas solo se bloquean si NO es mi turno, la partida no está en curso o hay una reacción pendiente.
  const canAct = isMyTurn && game.status === 'IN_PROGRESS' && !game.pendingReaction;
  const subPhase = game.turnSubPhase;
  const mustRedirect = canAct && subPhase === 'MUST_REDIRECT';
  // DISCARD y "Terminar Turno" dependen de la sub-fase (SPEC §7.5.5).
  const discardAllowed = !subPhase;
  const canEndTurn =
    canAct &&
    (subPhase === 'POST_SECOND_OPINION' || subPhase === 'OVERTIME' || subPhase === 'POST_APPARITION');
  const isApparition = subPhase === 'POST_APPARITION';
  const apparitionCard = isApparition
    ? me.hand.find((c) => c.id === game.apparitionCardId)
    : undefined;
  const remainingPlays = game.remainingPlays ?? 0;
  const handLocked = !canAct || mustRedirect;
  const healthy = countWinningOrgans(me.body);
  const discarding = interaction.kind === 'DISCARD';
  const selectedIds = discarding ? interaction.selected : [];
  const playingCardId = 'card' in interaction ? interaction.card.id : null;

  return (
    <section
      id="player-zone"
      className={`glass mx-auto flex w-full max-w-7xl flex-col gap-4 rounded-3xl p-4 sm:p-5 ${
        isMyTurn ? 'ring-2 ring-virus-400/60 shadow-[0_0_44px_-10px_hsl(152_90%_58%/0.7)]' : ''
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-white">
          {me.nickname} <span className="text-xs font-medium text-slate-400">(Tú)</span>
          {me.isHost && <Crown size={14} className="text-amber-300" aria-label="Host" />}
        </h2>
        {me.trickOrTreatCard && <TrickOrTreatBadge whose="self" />}

        <div className="flex min-w-48 flex-1 items-center gap-3 sm:max-w-sm">
          <span id="healthy-progress" className="whitespace-nowrap text-sm text-slate-200">
            Órganos sanos: <b className="text-virus-400">{healthy}</b> / {ORGANS_TO_WIN}
          </span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
            <motion.div
              className="h-full rounded-full bg-linear-to-r from-virus-400 to-toxic-400"
              animate={{ width: `${Math.min(1, healthy / ORGANS_TO_WIN) * 100}%` }}
              transition={{ type: 'spring', stiffness: 120, damping: 18 }}
            />
          </div>
        </div>
      </div>

      <div className="scroll-thin flex min-h-36 gap-2 overflow-x-auto pb-1">
        <AnimatePresence initial={false}>
          {me.body.map((slot) => (
            <OrganSlotView
              key={slot.slotId}
              slot={slot}
              highlight={getSlotHighlight(me.playerId, slot)}
              onClick={() => onSlotClick(me.playerId, slot)}
            />
          ))}
        </AnimatePresence>
        {me.body.length === 0 && (
          <p className="m-auto text-xs italic text-slate-500">
            Tu cuerpo está vacío: juega un órgano para empezar.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-white/10 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">Tu mano</p>
          {!isMyTurn && <span className="text-xs text-slate-500">Espera tu turno…</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {discarding && (
              <motion.button
                id="confirm-discard-button"
                type="button"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="btn btn-primary touch-manipulation !px-4 !py-2 text-sm [-webkit-tap-highlight-color:transparent]"
                disabled={selectedIds.length === 0}
                onClick={onConfirmDiscard}
              >
                <Check size={16} /> Confirmar Descarte ({selectedIds.length})
              </motion.button>
            )}
            {discardAllowed && (
              <button
                id="discard-mode-button"
                type="button"
                className="btn btn-ghost touch-manipulation !px-4 !py-2 text-sm [-webkit-tap-highlight-color:transparent]"
                disabled={!canAct || me.hand.length === 0}
                onClick={onToggleDiscardMode}
              >
                {discarding ? (
                  <>
                    <X size={16} /> Cancelar descarte
                  </>
                ) : (
                  <>
                    <Trash2 size={16} /> Modo Descarte
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {canEndTurn && (
          <motion.div
            id="sub-phase-banner"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300/50 bg-amber-300/10 p-3"
          >
            {isApparition ? (
              <Ghost size={20} className="shrink-0 text-amber-300" />
            ) : subPhase === 'OVERTIME' ? (
              <Hourglass size={20} className="shrink-0 text-amber-300" />
            ) : (
              <Stethoscope size={20} className="shrink-0 text-amber-300" />
            )}
            <div className="min-w-0 flex-1">
              {isApparition ? (
                <>
                  <p className="text-sm font-bold text-amber-100">
                    👻 Aparición · {apparitionCard ? apparitionCard.name : 'carta recuperada'}
                  </p>
                  <p className="text-xs text-amber-100/80">
                    Puedes jugar la carta recuperada (resaltada en tu mano) o quedarte con ella y terminar el
                    turno. No se puede descartar.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold text-amber-100">
                    {subPhase === 'OVERTIME' ? 'Horas Extra' : 'Segunda Opinión'}
                    {' · '}
                    <span id="remaining-plays">
                      {remainingPlays} {remainingPlays === 1 ? 'jugada extra' : 'jugadas extra'}
                    </span>
                  </p>
                  <p className="text-xs text-amber-100/80">
                    {subPhase === 'OVERTIME'
                      ? 'Juega más cartas sin robar o termina el turno cuando quieras. No se puede descartar.'
                      : 'Puedes jugar 1 carta de las recibidas o terminar el turno. No se puede descartar.'}
                  </p>
                </>
              )}
            </div>
            <button
              id="end-turn-button"
              type="button"
              className="btn btn-primary touch-manipulation !px-5 !py-2.5 text-sm font-bold shadow-[0_0_28px_-4px_hsl(152_90%_58%/0.9)]"
              onClick={onEndTurn}
            >
              <Flag size={16} /> {isApparition ? 'Terminar Turno (Quedarse carta)' : 'Terminar Turno'}
            </button>
          </motion.div>
        )}

        {discarding && (
          <p className="text-xs text-amber-200/90">
            Selecciona de 1 a 3 cartas de tu mano para descartarlas; luego robarás hasta tener 3.
          </p>
        )}

        <div id="player-hand" className="flex min-h-48 flex-wrap items-end justify-center gap-3 pt-5">
          <AnimatePresence initial={false}>
            {me.hand.map((card) => {
              // Solo se bloquean por regla fuera del modo descarte (descartar siempre es posible).
              const blockedByRule = !discarding && unplayableReason(card, game) !== null;
              const apparitionPlayable = isApparition && card.id === game.apparitionCardId;
              return (
                <motion.div
                  key={card.id}
                  layout
                  initial={{ opacity: 0, y: 40, scale: 0.8 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -40, scale: 0.7 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 26 }}
                  className={`touch-manipulation rounded-2xl [-webkit-tap-highlight-color:transparent] ${
                    apparitionPlayable && canAct ? 'ring-4 ring-orange-300/80' : ''
                  }`}
                >
                  <CardView
                    card={card}
                    size="md"
                    // El Traje de Protección sigue siendo tocable para mostrar el aviso de "solo reacción".
                    disabled={
                      (handLocked || (blockedByRule && !apparitionPlayable)) &&
                      card.treatmentType !== 'HAZMAT_SUIT'
                    }
                    selected={selectedIds.includes(card.id) || playingCardId === card.id}
                    onClick={() => onHandCardClick(card)}
                  />
                </motion.div>
              );
            })}
          </AnimatePresence>
          {me.hand.length === 0 && <p className="m-auto text-sm italic text-slate-500">Sin cartas en mano</p>}
        </div>
      </div>
    </section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Info, Loader2 } from 'lucide-react';
import type { Card, ClientGameStateDTO, ExperimentMode, OrganSlot, SwapDirection } from '@virus/shared';
import { useGameStore } from '../../store/useGameStore';
import { ActionFeed } from './ActionFeed';
import { ActionPrompt } from './ActionPrompt';
import { HazmatReactionModal } from './HazmatReactionModal';
import { OpponentPanel } from './OpponentPanel';
import { PlayerZone } from './PlayerZone';
import { TopBar } from './TopBar';
import { VictoryModal } from './VictoryModal';
import { nicknameOf } from './cardMeta';
import {
  HAZMAT_OWN_TURN_NOTICE,
  IDLE,
  computeSlotHighlight,
  isPlayerTargetable,
  startInteractionFor,
  unplayableReason,
} from './interaction';
import type { Interaction } from './interaction';

const MAX_DISCARD = 3;
const NOTICE_DURATION_MS = 3200;

function BoardInner({ game }: { game: ClientGameStateDTO }) {
  const gameOver = useGameStore((s) => s.gameOver);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const requestRematch = useGameStore((s) => s.requestRematch);
  const playCard = useGameStore((s) => s.playCard);
  const discardCards = useGameStore((s) => s.discardCards);
  const endTurn = useGameStore((s) => s.endTurn);
  const respondReaction = useGameStore((s) => s.respondReaction);

  const [interaction, setInteraction] = useState<Interaction>(IDLE);
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const showNotice = (text: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice({ id: Date.now(), text });
    noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
  };

  const finished = game.status === 'FINISHED' || game.winnerId !== null;
  // Con una ventana de reacción abierta el turno está en pausa: el atacante no puede actuar (SPEC §7.5.4).
  const canAct = game.turnState.isMyTurn && game.status === 'IN_PROGRESS' && !game.pendingReaction;
  const subPhase = game.turnSubPhase;
  const redirect = canAct && subPhase === 'MUST_REDIRECT' ? (game.pendingRedirect ?? null) : null;
  // DISCARD está prohibido en POST_SECOND_OPINION, OVERTIME y MUST_REDIRECT (SPEC §7.5.5).
  const discardAllowed = !subPhase;

  // El estado del servidor manda: si cambia el turno o la carta ya no está en mano, se limpia la selección.
  useEffect(() => {
    setInteraction((prev) => {
      if (prev.kind === 'IDLE') return prev;
      if (!canAct) return IDLE;
      if ('card' in prev && !game.me.hand.some((c) => c.id === prev.card.id)) return IDLE;
      if (prev.kind === 'DISCARD') {
        if (!discardAllowed) return IDLE;
        const selected = prev.selected.filter((id) => game.me.hand.some((c) => c.id === id));
        return selected.length === prev.selected.length ? prev : { kind: 'DISCARD', selected };
      }
      return prev;
    });
  }, [game, canAct, discardAllowed]);

  // Reset estricto: cualquier cambio de turno/jugador activo/propiedad del turno limpia selección, modo descarte
  // y asistentes de trasplante/contagio, para que el turno propio siempre arranque desbloqueado.
  const { turnNumber, currentPlayerId, isMyTurn } = game.turnState;
  useEffect(() => {
    setInteraction(IDLE);
  }, [turnNumber, currentPlayerId, isMyTurn]);

  // Redirección obligatoria: entra solo en modo de selección de objetivo para `pendingRedirect.card`,
  // excluyendo a quienes usaron el Traje de Protección (SPEC §7.5.5).
  const redirectCard = redirect?.card ?? null;
  const redirectExcluded = redirect?.excludedPlayerIds;
  const interactionKind = interaction.kind;
  useEffect(() => {
    if (!redirectCard) return;
    setInteraction((prev) => {
      if ('card' in prev && prev.card.id === redirectCard.id) return prev;
      const start = startInteractionFor(redirectCard, redirectExcluded);
      return start.kind === 'INTERACTION' ? start.interaction : prev;
    });
  }, [redirectCard, redirectExcluded, interactionKind]);

  const reset = () => setInteraction(IDLE);

  // ---------- Mano ----------
  const handleHandCard = (card: Card) => {
    // HAZMAT_SUIT: solo reacción; en el turno propio únicamente puede descartarse.
    if (card.treatmentType === 'HAZMAT_SUIT' && interaction.kind !== 'DISCARD') {
      showNotice(HAZMAT_OWN_TURN_NOTICE);
      return;
    }
    if (!canAct || redirect) return;

    if (interaction.kind === 'DISCARD') {
      const already = interaction.selected.includes(card.id);
      if (!already && interaction.selected.length >= MAX_DISCARD) return;
      setInteraction({
        kind: 'DISCARD',
        selected: already
          ? interaction.selected.filter((id) => id !== card.id)
          : [...interaction.selected, card.id],
      });
      return;
    }

    // Pulsar de nuevo la carta en juego cancela la selección.
    if ('card' in interaction && interaction.card.id === card.id) {
      reset();
      return;
    }

    const reason = unplayableReason(card, game);
    if (reason) {
      showNotice(reason);
      return;
    }

    const start = startInteractionFor(card);
    if (start.kind === 'PLAY_DIRECT') {
      playCard(card.id, null);
      reset();
    } else if (start.kind === 'INTERACTION') {
      setInteraction(start.interaction);
    }
  };

  // ---------- Descarte ----------
  const toggleDiscardMode = () => {
    if (!discardAllowed) return;
    setInteraction((prev) => (prev.kind === 'DISCARD' ? IDLE : { kind: 'DISCARD', selected: [] }));
  };

  const confirmDiscard = () => {
    if (!discardAllowed || interaction.kind !== 'DISCARD' || interaction.selected.length === 0) return;
    discardCards(interaction.selected);
    reset();
  };

  // ---------- Órganos ----------
  const getSlotHighlight = (ownerId: string, slot: OrganSlot) =>
    canAct ? computeSlotHighlight(interaction, game, ownerId, slot) : 'none';

  const handleSlotClick = (ownerId: string, slot: OrganSlot) => {
    if (!canAct) return;
    const highlight = computeSlotHighlight(interaction, game, ownerId, slot);
    if (highlight === 'none') return;

    switch (interaction.kind) {
      case 'TARGET_SLOT':
        if (highlight !== 'valid') return;
        playCard(interaction.card.id, { targetPlayerId: ownerId, targetSlotId: slot.slotId });
        reset();
        return;

      case 'TRANSPLANT': {
        if (highlight === 'selected') {
          setInteraction({ ...interaction, first: null });
          return;
        }
        if (highlight !== 'valid') return;
        if (!interaction.first) {
          setInteraction({ ...interaction, first: { playerId: ownerId, slotId: slot.slotId } });
          return;
        }
        // ALIEN_TRANSPLANT (SPEC §8.5.2) usa source/target; TRANSPLANT, first/second.
        playCard(
          interaction.card.id,
          interaction.card.treatmentType === 'ALIEN_TRANSPLANT'
            ? {
                sourcePlayerId: interaction.first.playerId,
                sourceSlotId: interaction.first.slotId,
                targetPlayerId: ownerId,
                targetSlotId: slot.slotId,
              }
            : {
                firstPlayerId: interaction.first.playerId,
                firstSlotId: interaction.first.slotId,
                secondPlayerId: ownerId,
                secondSlotId: slot.slotId,
              },
        );
        reset();
        return;
      }

      case 'EXPERIMENT': {
        // Elegir (o deseleccionar) el órgano; el modo se decide en el selector flotante.
        if (highlight === 'selected') {
          setInteraction({ ...interaction, chosen: null });
          return;
        }
        if (highlight !== 'valid') return;
        setInteraction({ ...interaction, chosen: { playerId: ownerId, slotId: slot.slotId } });
        return;
      }

      case 'CONTAGION': {
        if (ownerId === game.me.playerId) {
          if (highlight === 'selected') {
            setInteraction({ ...interaction, pendingFromSlotId: null });
          } else if (highlight === 'valid') {
            setInteraction({ ...interaction, pendingFromSlotId: slot.slotId });
          }
          return;
        }
        if (highlight !== 'valid' || !interaction.pendingFromSlotId) return;
        setInteraction({
          ...interaction,
          pendingFromSlotId: null,
          transfers: [
            ...interaction.transfers,
            { fromSlotId: interaction.pendingFromSlotId, toPlayerId: ownerId, toSlotId: slot.slotId },
          ],
        });
        return;
      }

      default:
        return;
    }
  };

  // ---------- Rivales (Error Médico / Segunda Opinión / Truco o Trato) ----------
  const handleSelectPlayer = (opponent: ClientGameStateDTO['opponents'][number]) => {
    if (!canAct || interaction.kind !== 'TARGET_PLAYER') return;
    if (!isPlayerTargetable(interaction, opponent)) return;
    playCard(interaction.card.id, { targetPlayerId: opponent.playerId });
    reset();
  };

  // ---------- Selectores flotantes de Halloween ----------
  const chooseExperimentMode = (experimentMode: ExperimentMode) => {
    if (interaction.kind !== 'EXPERIMENT' || !interaction.chosen) return;
    playCard(interaction.card.id, {
      targetPlayerId: interaction.chosen.playerId,
      targetSlotId: interaction.chosen.slotId,
      experimentMode,
    });
    reset();
  };

  const chooseSwapDirection = (direction: SwapDirection) => {
    if (interaction.kind !== 'BODY_SWAP') return;
    playCard(interaction.card.id, { direction });
    reset();
  };

  const confirmContagion = () => {
    if (interaction.kind !== 'CONTAGION' || interaction.transfers.length === 0) return;
    playCard(interaction.card.id, { transfers: interaction.transfers });
    reset();
  };

  const removeTransfer = (index: number) => {
    if (interaction.kind !== 'CONTAGION') return;
    setInteraction({
      ...interaction,
      transfers: interaction.transfers.filter((_, i) => i !== index),
    });
  };

  // Salas grandes (7–12 jugadores, SPEC §9.4): rivales en grilla densa (md+) o fila deslizable (móvil).
  // Con 2–6 jugadores el layout original se mantiene intacto.
  const isLargeRoom = game.opponents.length >= 6;

  const opponentCols =
    game.opponents.length <= 1
      ? 'grid-cols-1'
      : game.opponents.length === 2
        ? 'grid-cols-1 lg:grid-cols-2'
        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';

  const winnerNickname =
    gameOver?.winnerNickname ?? (game.winnerId ? nicknameOf(game, game.winnerId) : '');

  return (
    <main className="relative min-h-screen overflow-x-hidden px-3 pb-10 pt-2 sm:px-5">
      <div className="bg-ambient pointer-events-none fixed inset-0 -z-10" />
      <div className="bg-grid pointer-events-none fixed inset-0 -z-10" />

      <div className="flex flex-col gap-4">
        <TopBar game={game} onLeave={leaveRoom} />
        <ActionFeed game={game} />

        <section
          id="opponents-zone"
          className={
            isLargeRoom
              ? 'scroll-thin mx-auto flex w-full max-w-7xl snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-2 pt-1 md:grid md:grid-cols-3 md:gap-3 md:overflow-visible md:px-0 md:pb-0 md:pt-0 lg:grid-cols-4'
              : `mx-auto grid w-full max-w-7xl gap-3 ${opponentCols}`
          }
          aria-label="Rivales"
        >
          {game.opponents.map((opponent) => (
            <OpponentPanel
              key={opponent.playerId}
              opponent={opponent}
              isCurrentTurn={game.turnState.currentPlayerId === opponent.playerId}
              targetable={canAct && isPlayerTargetable(interaction, opponent)}
              onSelectPlayer={() => handleSelectPlayer(opponent)}
              getSlotHighlight={getSlotHighlight}
              onSlotClick={handleSlotClick}
              compact={isLargeRoom}
            />
          ))}
        </section>

        <ActionPrompt
          interaction={interaction}
          game={game}
          isRedirect={Boolean(redirect)}
          onCancel={reset}
          onConfirmContagion={confirmContagion}
          onRemoveTransfer={removeTransfer}
          onChooseExperimentMode={chooseExperimentMode}
          onChooseSwapDirection={chooseSwapDirection}
        />

        <PlayerZone
          game={game}
          interaction={interaction}
          onHandCardClick={handleHandCard}
          onToggleDiscardMode={toggleDiscardMode}
          onConfirmDiscard={confirmDiscard}
          onEndTurn={endTurn}
          getSlotHighlight={getSlotHighlight}
          onSlotClick={handleSlotClick}
        />
      </div>

      <HazmatReactionModal game={game} onRespond={(useHazmat) => respondReaction(useHazmat)} />

      <AnimatePresence>
        {notice && (
          <motion.div
            key={notice.id}
            id="game-notice"
            role="status"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] mx-auto flex w-fit max-w-[90vw] items-center gap-2 rounded-2xl border border-amber-300/40 bg-ink-900/95 px-4 py-2.5 text-sm text-amber-100 shadow-xl backdrop-blur"
          >
            <Info size={16} className="shrink-0 text-amber-300" /> {notice.text}
          </motion.div>
        )}
      </AnimatePresence>

      <VictoryModal
        open={finished}
        winnerNickname={winnerNickname}
        iWon={game.winnerId === game.me.playerId}
        isHost={game.me.isHost}
        onRematch={requestRematch}
        onLeave={leaveRoom}
      />
    </main>
  );
}

/** Tablero completo e interactivo. Solo renderiza `game:state_sync`; emite intenciones vía store. */
export function GameBoard() {
  const game = useGameStore((s) => s.game);

  if (!game) {
    return (
      <main className="bg-ambient flex min-h-screen flex-col items-center justify-center gap-4 text-slate-300">
        <Loader2 className="animate-spin text-virus-400" size={36} />
        <p id="waiting-state-message">Esperando el estado de la partida…</p>
      </main>
    );
  }

  return <BoardInner game={game} />;
}

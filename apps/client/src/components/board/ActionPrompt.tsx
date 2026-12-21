import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Biohazard, Bug, Check, Crosshair, ShieldAlert, Syringe, X } from 'lucide-react';
import type { ClientGameStateDTO, ExperimentMode, SwapDirection } from '@virus/shared';
import type { Interaction } from './interaction';
import { bodyOf, promptFor } from './interaction';
import { isEvolvedInfected, nicknameOf } from './cardMeta';

interface ActionPromptProps {
  interaction: Interaction;
  game: ClientGameStateDTO;
  /** true durante `MUST_REDIRECT` en mi turno: la selección es obligatoria y no se puede cancelar. */
  isRedirect?: boolean;
  onCancel: () => void;
  onConfirmContagion: () => void;
  onRemoveTransfer: (index: number) => void;
  /** FAILED_EXPERIMENT: modo elegido sobre el órgano objetivo. */
  onChooseExperimentMode: (mode: ExperimentMode) => void;
  /** BODY_SWAP: sentido de rotación elegido. */
  onChooseSwapDirection: (direction: SwapDirection) => void;
}

/** Guía contextual de selección de objetivos + asistente de Contagio + selectores flotantes de Halloween. */
export function ActionPrompt({
  interaction,
  game,
  isRedirect = false,
  onCancel,
  onConfirmContagion,
  onRemoveTransfer,
  onChooseExperimentMode,
  onChooseSwapDirection,
}: ActionPromptProps) {
  const text = promptFor(interaction, game);
  const redirectCard = isRedirect ? (game.pendingRedirect?.card ?? null) : null;
  const card = 'card' in interaction ? interaction.card : redirectCard;

  // FAILED_EXPERIMENT: órgano elegido y su estado, para explicar el efecto de cada modo.
  const chosenSlot =
    interaction.kind === 'EXPERIMENT' && interaction.chosen
      ? bodyOf(game, interaction.chosen.playerId).find((s) => s.slotId === interaction.chosen?.slotId)
      : undefined;
  const experimentTargetName = chosenSlot
    ? `${chosenSlot.organCard.name} de ${interaction.kind === 'EXPERIMENT' && interaction.chosen
      ? interaction.chosen.playerId === game.me.playerId
        ? 'ti'
        : nicknameOf(game, interaction.chosen.playerId)
      : ''
    }`
    : '';
  const evolved = chosenSlot ? isEvolvedInfected(chosenSlot) : false;
  const virusEffect =
    chosenSlot?.status === 'INFECTED' ? 'Extirpa el órgano infectado' : 'Destruye la vacuna';
  const medicineEffect = evolved
    ? 'Un virus evolucionado no se cura con medicina estándar'
    : chosenSlot?.status === 'INFECTED'
      ? 'Cura la infección'
      : 'Inmuniza el órgano';

  // BODY_SWAP (mutators.ts `playBodySwap`): CLOCKWISE desplaza el cuerpo del índice i al i+1, así que
  // `me` recibe de su predecesor en `turnOrder` y entrega a su sucesor; COUNTER_CLOCKWISE es el inverso.
  const swapTurnOrder = game.turnState.turnOrder;
  const swapMyIndex = swapTurnOrder.indexOf(game.me.playerId);
  const swapCount = swapTurnOrder.length;
  const swapPrevId =
    swapMyIndex >= 0 && swapCount > 0
      ? swapTurnOrder[(swapMyIndex - 1 + swapCount) % swapCount]
      : undefined;
  const swapNextId =
    swapMyIndex >= 0 && swapCount > 0 ? swapTurnOrder[(swapMyIndex + 1) % swapCount] : undefined;
  const prevNickname = swapPrevId ? nicknameOf(game, swapPrevId) : 'Un jugador';
  const nextNickname = swapNextId ? nicknameOf(game, swapNextId) : 'Un jugador';
  const swapIsDuel = swapCount === 2;
  const swapLines = (direction: SwapDirection): string[] => {
    if (swapIsDuel) return [`Intercambias con ${nextNickname}`];
    if (swapCount < 3) return [];
    return direction === 'CLOCKWISE'
      ? [`Recibes de ${prevNickname}`, `Das a ${nextNickname}`]
      : [`Recibes de ${nextNickname}`, `Das a ${prevNickname}`];
  };
  const swapHasVirus2 = game.config.expansions.includes('VIRUS_2');

  return (
    <>
      <AnimatePresence>
        {interaction.kind === 'EXPERIMENT' && chosenSlot && (
          <motion.div
            key="experiment-selector"
            id="experiment-mode-selector"
            role="dialog"
            aria-label="Elegir modo del Experimento Fallido"
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.97 }}
            className="fixed inset-x-3 bottom-6 z-50 mx-auto w-auto max-w-md rounded-2xl border border-orange-300/60 bg-ink-900/95 p-4 shadow-[0_0_44px_-8px_hsl(28_95%_58%/0.7)] backdrop-blur"
          >
            <p className="mb-1 text-xs font-bold uppercase tracking-widest text-orange-300">
              🧪 Experimento Fallido
            </p>
            <p className="mb-3 text-sm text-slate-100">
              ¿Cómo lo usas sobre <b>{experimentTargetName}</b>?
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                id="experiment-virus-button"
                type="button"
                className="btn btn-primary flex-col !items-start !gap-0.5 !py-2.5 text-left text-sm"
                onClick={() => onChooseExperimentMode('VIRUS')}
              >
                <span className="inline-flex items-center gap-1.5 font-bold">
                  <Biohazard size={16} /> Usar como Virus
                </span>
                <span className="text-[11px] font-normal opacity-80">{virusEffect}</span>
              </button>
              <button
                id="experiment-medicine-button"
                type="button"
                className="btn btn-primary flex-col !items-start !gap-0.5 !py-2.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-40"
                disabled={evolved}
                title={evolved ? 'Un virus evolucionado no puede curarse con una medicina estándar.' : undefined}
                onClick={() => onChooseExperimentMode('MEDICINE')}
              >
                <span className="inline-flex items-center gap-1.5 font-bold">
                  <Syringe size={16} /> Usar como Medicina
                </span>
                <span className="text-[11px] font-normal opacity-80">{medicineEffect}</span>
              </button>
            </div>
            {!isRedirect && (
              <button
                type="button"
                className="btn btn-ghost mt-2 w-full !py-1.5 text-xs"
                onClick={onCancel}
              >
                <X size={14} /> Cancelar
              </button>
            )}
          </motion.div>
        )}

        {interaction.kind === 'BODY_SWAP' && (
          <motion.div
            key="body-swap-selector"
            id="body-swap-selector"
            role="dialog"
            aria-label="Elegir sentido de rotación"
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.97 }}
            className="fixed inset-x-3 bottom-6 z-50 mx-auto w-auto max-w-lg rounded-2xl border border-orange-300/60 bg-ink-900/95 p-4 shadow-[0_0_44px_-8px_hsl(28_95%_58%/0.7)] backdrop-blur"
          >
            <p className="mb-1 text-xs font-bold uppercase tracking-widest text-orange-300">
              🔄 Cambio de Cuerpos
            </p>
            <p className="mb-3 text-sm text-slate-100">
              ¿En qué sentido rotan los cuerpos (órganos y Truco o Trato) según el orden de turno?
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                id="body-swap-clockwise-button"
                type="button"
                className="btn btn-primary min-h-[3.5rem] min-w-0 flex-col !items-center !gap-1 !py-2.5 text-sm font-bold"
                onClick={() => onChooseSwapDirection('CLOCKWISE')}
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  Sentido Horario <ArrowRight size={15} className="shrink-0" />
                </span>
                {swapLines('CLOCKWISE').length > 0 && (
                  <span className="flex w-full flex-col items-center gap-0.5 px-1">
                    {swapLines('CLOCKWISE').map((line) => (
                      <span
                        key={line}
                        className="w-full truncate text-center text-[11px] font-normal leading-tight opacity-85"
                      >
                        {line}
                      </span>
                    ))}
                  </span>
                )}
              </button>
              <button
                id="body-swap-counter-clockwise-button"
                type="button"
                className="btn btn-primary min-h-[3.5rem] min-w-0 flex-col !items-center !gap-1 !py-2.5 text-sm font-bold"
                onClick={() => onChooseSwapDirection('COUNTER_CLOCKWISE')}
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ArrowLeft size={15} className="shrink-0" /> Sentido Antihorario
                </span>
                {swapLines('COUNTER_CLOCKWISE').length > 0 && (
                  <span className="flex w-full flex-col items-center gap-0.5 px-1">
                    {swapLines('COUNTER_CLOCKWISE').map((line) => (
                      <span
                        key={line}
                        className="w-full truncate text-center text-[11px] font-normal leading-tight opacity-85"
                      >
                        {line}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            </div>
            {swapHasVirus2 && (
              <p className="mt-2 text-center text-[11px] text-slate-400">
                Si un rival usa Traje de Protección, la rotación lo salta.
              </p>
            )}
            {!isRedirect && (
              <button
                type="button"
                className="btn btn-ghost mt-2 w-full !py-1.5 text-xs"
                onClick={onCancel}
              >
                <X size={14} /> Cancelar
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {(redirectCard || (text && card)) && card && (
          <motion.div
            key="prompt"
            id="action-prompt"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            className={`mx-auto w-full max-w-3xl rounded-2xl border bg-ink-900/90 p-4 backdrop-blur ${isRedirect
                ? 'border-amber-300/60 shadow-[0_0_40px_-8px_hsl(45_100%_60%/0.6)]'
                : 'border-virus-400/40 shadow-[0_0_40px_-8px_hsl(152_90%_58%/0.6)]'
              }`}
          >
            {redirectCard && (
              <div
                id="redirect-banner"
                role="alert"
                className="mb-3 flex items-center gap-2 rounded-xl border border-amber-300/50 bg-amber-300/10 px-3 py-2 text-sm font-semibold text-amber-100"
              >
                <ShieldAlert size={18} className="shrink-0 text-amber-300" />
                ¡Traje de Protección activado! Elige un nuevo objetivo válido para {redirectCard.name}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Crosshair size={18} className="text-virus-400" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase tracking-widest text-virus-400">
                  Jugando: {card.name}
                </p>
                <p className="text-sm text-slate-100">
                  {text ?? 'Elige un objetivo válido.'}
                </p>
              </div>
              {!isRedirect && (
                <button
                  id="cancel-selection-button"
                  type="button"
                  className="btn btn-ghost !px-3 !py-2 text-sm"
                  onClick={onCancel}
                >
                  <X size={16} /> Cancelar selección
                </button>
              )}
            </div>

            {interaction.kind === 'CONTAGION' && (
              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Bug size={14} /> Transferencias ({interaction.transfers.length})
                </p>
                <ul className="flex flex-col gap-1.5">
                  <AnimatePresence initial={false}>
                    {interaction.transfers.map((t, i) => {
                      const from = game.me.body.find((s) => s.slotId === t.fromSlotId);
                      const to = bodyOf(game, t.toPlayerId).find((s) => s.slotId === t.toSlotId);
                      return (
                        <motion.li
                          key={`${t.fromSlotId}-${t.toSlotId}`}
                          initial={{ opacity: 0, x: -12 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 12 }}
                          className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5 text-sm"
                        >
                          <span className="text-lime-300">{from?.organCard.name ?? 'Órgano propio'}</span>
                          <ArrowRight size={14} className="text-slate-400" />
                          <span className="text-slate-100">
                            {nicknameOf(game, t.toPlayerId)} · {to?.organCard.name ?? 'Órgano'}
                          </span>
                          <button
                            type="button"
                            aria-label="Quitar transferencia"
                            className="ml-auto rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-danger-400"
                            onClick={() => onRemoveTransfer(i)}
                          >
                            <X size={14} />
                          </button>
                        </motion.li>
                      );
                    })}
                  </AnimatePresence>
                </ul>
                {interaction.transfers.length === 0 && (
                  <p className="text-xs italic text-slate-500">
                    Aún no has agregado ninguna transferencia. Debes mover al menos un virus.
                  </p>
                )}
                <button
                  id="confirm-contagion-button"
                  type="button"
                  className="btn btn-primary mt-3 !py-2 text-sm"
                  disabled={interaction.transfers.length === 0}
                  onClick={onConfirmContagion}
                >
                  <Check size={16} /> Confirmar Contagio
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

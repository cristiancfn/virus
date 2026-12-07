import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import type { ClientGameStateDTO } from '@virus/shared';
import { CardView } from './CardView';
import { cardNameFromId, nicknameOf } from './cardMeta';

/** Duración de la ventana de reacción (HAZMAT_REACTION_TIMEOUT_MS en @virus/shared, SPEC §7.5.4). */
const REACTION_WINDOW_MS = 12_000;

/**
 * Milisegundos restantes hasta `expiresAt`. `expiresAt` viene del reloj del servidor: si el reloj local
 * difiere de forma evidente (fuera de 0–12 s), se asume la ventana completa desde el primer render.
 */
function useReactionCountdown(expiresAt: number | null): number {
  const deadlineRef = useRef<{ expiresAt: number; deadline: number } | null>(null);
  const [remaining, setRemaining] = useState(REACTION_WINDOW_MS);

  useEffect(() => {
    if (expiresAt === null) {
      deadlineRef.current = null;
      return;
    }
    if (deadlineRef.current?.expiresAt !== expiresAt) {
      const raw = expiresAt - Date.now();
      const trusted = raw > 0 && raw <= REACTION_WINDOW_MS + 500;
      deadlineRef.current = {
        expiresAt,
        deadline: Date.now() + (trusted ? raw : REACTION_WINDOW_MS),
      };
    }
    const tick = () => {
      const d = deadlineRef.current?.deadline ?? Date.now();
      setRemaining(Math.max(0, Math.min(REACTION_WINDOW_MS, d - Date.now())));
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  return remaining;
}

interface HazmatReactionModalProps {
  game: ClientGameStateDTO;
  onRespond: (useHazmat: boolean) => void;
}

/** Modal prioritario: un rival te ataca y puedes responder con Traje de Protección (12 s). */
export function HazmatReactionModal({ game, onRespond }: HazmatReactionModalProps) {
  const reaction = game.pendingReaction;
  const active = reaction?.canReact === true ? reaction : null;
  const remaining = useReactionCountdown(active ? active.expiresAt : null);
  const [responded, setResponded] = useState(false);

  // Una nueva ventana (otro expiresAt) vuelve a habilitar los botones.
  const expiresAt = active?.expiresAt ?? null;
  useEffect(() => {
    setResponded(false);
  }, [expiresAt]);

  const respond = (useHazmat: boolean) => {
    if (responded) return;
    setResponded(true);
    onRespond(useHazmat);
  };

  const seconds = Math.ceil(remaining / 1000);
  const progress = remaining / REACTION_WINDOW_MS;
  const urgent = seconds <= 4;

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="hazmat-reaction"
          id="hazmat-reaction-modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="hazmat-reaction-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.94 }}
            className="glass w-full max-w-md rounded-3xl border border-amber-300/50 p-6 shadow-[0_0_60px_-10px_hsl(45_100%_60%/0.6)]"
          >
            <div className="flex items-center gap-3">
              <span className="flex size-11 items-center justify-center rounded-full bg-amber-300/15 text-amber-200">
                <ShieldAlert size={24} />
              </span>
              <div className="min-w-0">
                <h2 id="hazmat-reaction-title" className="text-lg font-bold text-white">
                  ¡Te están atacando!
                </h2>
                <p className="text-sm text-slate-300">
                  {nicknameOf(game, active.attackerId)} jugó{' '}
                  <b className="text-amber-200">{cardNameFromId(active.attackCard.id, game)}</b>
                  {active.isRedirected ? ' (redirigida)' : ''}.
                </p>
              </div>
            </div>

            <div className="my-5 flex justify-center">
              <CardView card={active.attackCard} size="md" />
            </div>

            <div
              className="h-2 w-full overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={12}
              aria-valuenow={seconds}
              aria-label="Tiempo para reaccionar"
            >
              <div
                className={`h-full rounded-full ${urgent ? 'bg-danger-400' : 'bg-amber-300'}`}
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            <p
              className={`mt-1.5 text-center text-xs font-semibold tabular-nums ${
                urgent ? 'text-danger-400' : 'text-slate-300'
              }`}
            >
              {seconds}s para decidir
            </p>

            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <button
                id="use-hazmat-button"
                type="button"
                disabled={responded}
                onClick={() => respond(true)}
                className="btn btn-primary flex-1 touch-manipulation"
              >
                <ShieldCheck size={18} /> Usar Traje de Protección
              </button>
              <button
                id="pass-hazmat-button"
                type="button"
                disabled={responded}
                onClick={() => respond(false)}
                className="btn btn-ghost flex-1 touch-manipulation"
              >
                <ShieldOff size={18} /> Dejar Pasar
              </button>
            </div>
            <p className="mt-3 text-center text-[11px] text-slate-400">
              Si usas el traje no robarás carta de reposición.
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

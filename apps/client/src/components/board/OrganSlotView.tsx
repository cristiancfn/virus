import { AnimatePresence, motion } from 'framer-motion';
import { Cpu, Flame, Zap } from 'lucide-react';
import type { OrganSlot } from '@virus/shared';
import { CardView } from './CardView';
import {
  STATUS_META,
  VARIANT_META,
  isBionicSlot,
  isEvolvedInfected,
  isMutantSlot,
} from './cardMeta';

export type SlotHighlight = 'none' | 'valid' | 'selected' | 'dim';

interface OrganSlotViewProps {
  slot: OrganSlot;
  highlight?: SlotHighlight;
  onClick?: () => void;
  /** Salas grandes (7–12 jugadores): versión reducida del órgano. Por defecto `false` (diseño original). */
  compact?: boolean;
}

const HIGHLIGHT_CLASSES: Record<SlotHighlight, string> = {
  none: 'border-white/10',
  valid: 'border-virus-400 bg-virus-400/10 shadow-[0_0_24px_-4px_hsl(152_90%_58%/0.8)]',
  selected: 'border-white bg-white/10 shadow-[0_0_28px_-2px_hsl(0_0%_100%/0.6)]',
  dim: 'border-white/5 opacity-40',
};

/** Órgano en mesa: carta base + modificadores apilados (virus/medicinas) + insignia de estado. */
export function OrganSlotView({
  slot,
  highlight = 'none',
  onClick,
  compact = false,
}: OrganSlotViewProps) {
  const status = STATUS_META[slot.status];
  const StatusIcon = status.Icon;
  const clickable = Boolean(onClick) && highlight !== 'dim' && highlight !== 'none';
  const bionic = isBionicSlot(slot);
  const evolved = isEvolvedInfected(slot);
  const mutant = isMutantSlot(slot);
  const accent = evolved
    ? 'shadow-[0_0_22px_-4px_hsl(80_90%_55%/0.7)]'
    : bionic
      ? 'shadow-[0_0_22px_-4px_hsl(187_95%_62%/0.6)]'
      : mutant
        ? 'shadow-[0_0_22px_-4px_hsl(28_95%_58%/0.7)]'
        : '';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.8, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-label={`${slot.organCard.name} (${status.label}${bionic ? ', biónico' : ''}${evolved ? ', virus evolucionado' : ''})`}
      id={`slot-${slot.slotId}`}
      onClick={clickable ? onClick : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
      whileHover={clickable ? { scale: 1.05 } : undefined}
      className={`relative flex flex-col items-center rounded-2xl border-2 transition-colors ${
        compact ? 'shrink-0 gap-1 p-1' : 'gap-1.5 p-2'
      } ${HIGHLIGHT_CLASSES[highlight]} ${accent} ${clickable ? 'cursor-pointer' : ''} ${
        compact && clickable
          ? 'touch-manipulation [-webkit-tap-highlight-color:transparent]'
          : ''
      }`}
    >
      <div className="flex items-end gap-1">
        <CardView card={slot.organCard} size={compact ? 'xs' : 'sm'} />
        <div className={`flex flex-col-reverse gap-1 ${compact ? '' : 'min-h-14'}`}>
          <AnimatePresence initial={false}>
            {slot.modifiers.map((mod) => (
              <motion.div
                key={mod.id}
                initial={{ opacity: 0, x: -10, scale: 0.7 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 10, scale: 0.7 }}
              >
                <CardView card={mod} size="xs" />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1">
        <span
          className={`inline-flex items-center gap-1 rounded-full border font-bold ${
            compact ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-[11px]'
          } ${status.badge}`}
        >
          <StatusIcon size={compact ? 11 : 12} />
          {status.label}
        </span>
        {bionic && (
          <span
            title={VARIANT_META.BIONIC.label}
            className={`inline-flex items-center gap-1 rounded-full border font-bold ${
              compact ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } ${VARIANT_META.BIONIC.badge}`}
          >
            <Cpu size={compact ? 11 : 12} /> Biónico
          </span>
        )}
        {mutant && (
          <span
            title={VARIANT_META.MUTANT.label}
            className={`inline-flex items-center gap-1 rounded-full border font-bold ${
              compact ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } ${VARIANT_META.MUTANT.badge}`}
          >
            <Flame size={compact ? 11 : 12} /> Mutante
          </span>
        )}
        {evolved && (
          <span
            title={VARIANT_META.EVOLVED.label}
            className={`inline-flex animate-pulse items-center gap-1 rounded-full border font-bold ${
              compact ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-[11px]'
            } ${VARIANT_META.EVOLVED.badge}`}
          >
            <Zap size={compact ? 11 : 12} /> Evolucionado
          </span>
        )}
      </div>
    </motion.div>
  );
}

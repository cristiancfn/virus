interface TrickOrTreatBadgeProps {
  /** `self`: zona propia (segunda persona). `rival`: panel de un rival (tercera persona). */
  whose: 'self' | 'rival';
}

const SELF_TEXT =
  'No puedes ganar hasta que cures, vacunes o inmunices un órgano de otro jugador.';
const RIVAL_TEXT =
  'No puede ganar hasta que cure, vacune o inmunice un órgano de otro jugador.';

/** Insignia 🎃 de Truco o Trato (SPEC §8.5.1): bloquea la victoria hasta transferirla curando a otro. */
export function TrickOrTreatBadge({ whose }: TrickOrTreatBadgeProps) {
  const text = whose === 'self' ? SELF_TEXT : RIVAL_TEXT;
  return (
    <span
      role="status"
      title={text}
      aria-label={`Truco o Trato. ${text}`}
      className="inline-flex min-w-0 flex-col rounded-xl border border-orange-300/60 bg-orange-500/15 px-2.5 py-1 text-orange-100 shadow-[0_0_18px_-4px_hsl(28_95%_58%/0.7)]"
    >
      <span className="text-xs font-bold">🎃 Truco o Trato</span>
      <span className="text-[10px] leading-tight text-orange-100/80">{text}</span>
    </span>
  );
}

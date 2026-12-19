import { motion } from 'motion/react';
import { EXPO } from '@/lib/utils';

/** Letters ride up out of a per-word mask. */
export function RiseTitle({ text }: { text: string }) {
  let n = 0;
  return (
    <h1 aria-label={text} className="whitespace-nowrap text-[clamp(28px,2.4vw,36px)] font-semibold leading-[1.04] tracking-[-0.025em]">
      {text.split(' ').map((w, wi, all) => (
        <span key={`${text}-${wi}`} aria-hidden="true">
          <span className="-mb-[.08em] inline-block overflow-hidden pb-[.08em] align-top">
            {[...w].map((c, ci) => (
              <motion.span key={ci} className="inline-block" initial={{ y: '110%' }} animate={{ y: 0 }} transition={{ duration: 0.8, ease: EXPO, delay: n++ * 0.02 }}>{c}</motion.span>
            ))}
          </span>
          {wi < all.length - 1 ? ' ' : null}
        </span>
      ))}
    </h1>
  );
}

import { motion } from 'motion/react';
import { EXPO } from '@/lib/utils';

/** Each digit a rolling strip. */
export function Odometer({ text }: { text: string }) {
  return (
    <span className="inline-flex h-[1.3em] overflow-hidden leading-[1.3]" aria-hidden="true">
      {[...text].map((ch, i) => /\d/.test(ch) ? (
        <span key={text.length - i} className="inline-block h-[1.3em] w-[.62em] overflow-hidden text-center">
          <motion.span className="flex flex-col" initial={false} animate={{ y: `${-Number(ch) * 1.3}em` }} transition={{ duration: 0.9, ease: EXPO }}>
            {'0123456789'.split('').map((d) => <span key={d} className="h-[1.3em]">{d}</span>)}
          </motion.span>
        </span>
      ) : <span key={`s${text.length - i}`}>{ch}</span>)}
    </span>
  );
}

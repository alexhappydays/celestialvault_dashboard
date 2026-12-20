import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { EXPO } from '@/lib/utils';
import { useSheen } from './sheen';

/** A card landing in reading order: up, a touch of scale, settle. Glass cards also catch a soft light that
    follows the pointer (`.sheen`). */
export function Land({ i = 0, className = '', children, label }: { i?: number; className?: string; children: ReactNode; label?: string }) {
  const sheen = useSheen<HTMLElement>();
  const lit = /\b(glass|lead)\b/.test(className);
  return (
    <motion.section aria-label={label} {...(lit ? sheen : {})} className={`${className} ${lit ? 'sheen' : ''}`} initial={{ opacity: 0, y: 22, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.85, ease: EXPO, delay: 0.05 + i * 0.07 }}>
      {children}
    </motion.section>
  );
}

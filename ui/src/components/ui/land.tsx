import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { EXPO } from '@/lib/utils';

/** A card landing in reading order: up, a touch of scale, settle. */
export function Land({ i = 0, className = '', children, label }: { i?: number; className?: string; children: ReactNode; label?: string }) {
  return (
    <motion.section aria-label={label} className={className} initial={{ opacity: 0, y: 22, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.85, ease: EXPO, delay: 0.05 + i * 0.07 }}>
      {children}
    </motion.section>
  );
}

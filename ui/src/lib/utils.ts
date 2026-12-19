/** Joins class names, dropping falsy ones (the shadcn `cn` without its dependencies). */
export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
export const CALM: [number, number, number, number] = [0.22, 1, 0.36, 1];

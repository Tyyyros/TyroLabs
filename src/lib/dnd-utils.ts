/** Convertit un objet transform dnd-kit en valeur CSS `translate3d`. */
export function toTranslate(transform: { x: number; y: number } | null): string | undefined {
  return transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined;
}

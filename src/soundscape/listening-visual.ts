import type { MusicAlbum } from '../music-types';
import { escape as e } from './service';
import { navIcon, turntable } from './artwork';

export type ListeningView = 'cover' | 'deck';
export const listeningView = (value: unknown): ListeningView => value === 'deck' ? 'deck' : 'cover';

export function listeningVisual(view: ListeningView, theme: string, album?: MusicAlbum) {
  const deck = view === 'deck', label = deck ? '切换为专辑封套视图' : '切换为唱片机视图';
  const sleeve = `<figure class="album-sleeve" title="拖动封套可轻微偏移">${album?.coverUrl ? `<img class="sleeve-image" src="${e(album.coverUrl)}" alt="${e(album.title)}专辑封面" draggable="false">` : `<div class="sleeve-empty" role="img" aria-label="暂无专辑封面">${navIcon('cover-view')}</div>`}</figure>`;
  return `<div class="deck-stage listening-visual" data-view="${view}"><div class="visual-surface">${deck ? turntable('porcelain') : sleeve}</div><div class="visual-tools"><button class="visual-toggle" data-action="playing-visual" title="${label}" aria-label="${label}" aria-pressed="${deck}">${navIcon(deck ? 'cover-view' : 'deck-view')}</button></div></div>`;
}

/** Cosmetic, bounded drag. It never seeks or mutates the audio transport. */
export function installSleeveDrag(root: HTMLElement, reducedMotion: () => boolean) {
  let active: { card: HTMLElement; pointer: number; x: number; y: number; width: number; height: number } | undefined;
  const reset = () => {
    const previous = active; active = undefined;
    if (!previous) return;
    previous.card.classList.remove('is-dragging');
    for (const key of ['--sleeve-x', '--sleeve-y', '--sleeve-rx', '--sleeve-ry']) previous.card.style.removeProperty(key);
    try { if (previous.card.hasPointerCapture(previous.pointer)) previous.card.releasePointerCapture(previous.pointer); } catch { /* Detached during navigation. */ }
  };
  root.addEventListener('pointerdown', event => {
    const card = (event.target as Element).closest<HTMLElement>('.album-sleeve');
    if (!card || event.button !== 0 || !event.isPrimary || reducedMotion()) return;
    reset(); const bounds = card.getBoundingClientRect();
    active = { card, pointer: event.pointerId, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height };
    try { card.setPointerCapture(event.pointerId); } catch { active = undefined; return; }
    card.classList.add('is-dragging'); if (event.pointerType === 'mouse') event.preventDefault();
  });
  root.addEventListener('pointermove', event => {
    if (!active || event.pointerId !== active.pointer) return;
    if (!active.card.isConnected || reducedMotion()) { reset(); return; }
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    const x = clamp((event.clientX - active.x) / Math.max(1, active.width * .4));
    const y = clamp((event.clientY - active.y) / Math.max(1, active.height * .4));
    active.card.style.setProperty('--sleeve-x', `${x * 10}px`); active.card.style.setProperty('--sleeve-y', `${y * 10}px`);
    active.card.style.setProperty('--sleeve-rx', `${-y * 3}deg`); active.card.style.setProperty('--sleeve-ry', `${x * 3}deg`);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) root.addEventListener(name, event => { if (active?.pointer === event.pointerId) reset(); });
  root.addEventListener('dragstart', event => { if ((event.target as Element).closest('.album-sleeve')) event.preventDefault(); });
  window.addEventListener('blur', reset);
  return reset;
}

import { escapeHtml } from '../utils/sanitize';

let toastContainer: HTMLElement | null = null;

function ensureToastContainer(): HTMLElement {
  if (!toastContainer || !document.body.contains(toastContainer)) {
    toastContainer = document.createElement('div');
    toastContainer.className = 'fixed bottom-5 right-5 z-[9999] flex flex-col gap-2 max-w-sm pointer-events-none';
    document.body.appendChild(toastContainer);
  }
  return toastContainer;
}

export function showToast(
  message: string,
  type: 'success' | 'error' | 'info' = 'info',
  durationMs = 3600
): void {
  const container = ensureToastContainer();
  const el = document.createElement('div');
  const palette =
    type === 'success'
      ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
      : type === 'error'
      ? 'bg-rose-950/95 border-rose-500/40 text-rose-100'
      : 'bg-zinc-900/95 border-amber-500/30 text-stone-100';

  const label = type === 'success' ? 'Done' : type === 'error' ? 'Notice' : 'Info';
  el.className = `pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl border shadow-2xl backdrop-blur-md text-sm transition-all duration-200 translate-y-2 opacity-0 ${palette}`;
  el.innerHTML = `
    <span class="font-semibold text-xs uppercase tracking-wider mt-0.5 opacity-80 shrink-0">${escapeHtml(label)}</span>
    <span class="leading-snug">${escapeHtml(message)}</span>
  `;
  container.appendChild(el);
  requestAnimationFrame(() => {
    el.classList.remove('translate-y-2', 'opacity-0');
  });

  window.setTimeout(() => {
    el.classList.add('translate-y-2', 'opacity-0');
    window.setTimeout(() => el.remove(), 220);
  }, durationMs);
}

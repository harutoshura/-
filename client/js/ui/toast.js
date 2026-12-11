import { $, el } from './dom.js';

export class Toasts {
  constructor(container = $('#toasts')) {
    this.container = container;
    this.count = 0;
  }

  show(message, type = 'info', duration = 3200) {
    if (!this.container || !message) return;
    while (this.container.children.length >= 5) this.container.firstElementChild?.remove();
    const close = el('button', { className: 'toast-close', text: '✕', attrs: { type: 'button', 'aria-label': '关闭' } });
    const toast = el(
      'div',
      { className: `toast ${type}`, attrs: { role: 'status' } },
      el('div', { className: 'toast-body', text: message }),
      close,
    );
    this.container.append(toast);
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'opacity .18s ease, transform .18s ease';
      setTimeout(() => toast.remove(), 190);
    };
    close.addEventListener('click', remove);
    setTimeout(remove, duration);
  }

  info(message, duration) {
    this.show(message, 'info', duration);
  }

  success(message, duration) {
    this.show(message, 'success', duration);
  }

  error(message, duration) {
    this.show(message, 'error', duration + 800);
  }
}

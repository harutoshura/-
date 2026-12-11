import { $, el } from './dom.js';

export class Dialogs {
  constructor(root = $('#modal-root')) {
    this.root = root;
    this.resolve = null;
    this.current = null;
    this.lastFocus = null;
    this.handleKey = (event) => {
      if (event.key === 'Escape' && this.current) {
        event.preventDefault();
        this.close(this.current.dismissValue);
      }
    };
  }

  open({ title = '提示', message = '', body = null, actions = null, dismissValue = null, className = '' }) {
    if (!this.root) return Promise.resolve(null);
    if (this.current) this.close(null);

    this.lastFocus = document.activeElement;
    this.current = { dismissValue };
    this.root.classList.remove('hidden');
    this.root.replaceChildren();

    const messageNode = message ? el('p', { text: message }) : null;
    const bodyNode = body ? el('div', { className: 'modal-body' }, body) : null;
    const buttons = (actions || [
      { label: '取消', value: null, variant: 'ghost' },
      { label: '确定', value: true, variant: 'primary' },
    ]).map((action) => {
      const button = el('button', {
        className: `btn ${action.variant || 'ghost'}`,
        text: action.label,
        attrs: { type: 'button' },
      });
      button.addEventListener('click', () => this.close(action.value));
      return button;
    });

    const card = el(
      'div',
      { className: `modal-card ${className}`.trim(), attrs: { role: 'dialog', 'aria-modal': 'true' } },
      el('h3', { text: title }),
      messageNode,
      bodyNode,
      el('div', { className: 'modal-actions' }, ...buttons),
    );

    this.root.append(card);
    this.root.onclick = (event) => {
      if (event.target === this.root) this.close(dismissValue);
    };
    document.addEventListener('keydown', this.handleKey);

    const focusTarget = card.querySelector('input, select, textarea, button.btn.primary, button');
    setTimeout(() => focusTarget?.focus(), 20);

    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  close(value) {
    if (!this.current) return;
    const resolve = this.resolve;
    this.resolve = null;
    this.current = null;
    this.root.classList.add('hidden');
    this.root.replaceChildren();
    this.root.onclick = null;
    document.removeEventListener('keydown', this.handleKey);
    if (this.lastFocus instanceof HTMLElement) this.lastFocus.focus?.();
    this.lastFocus = null;
    resolve?.(value);
  }

  confirm(title, message, options = {}) {
    return this.open({
      title,
      message,
      actions: [
        { label: options.cancelText || '取消', value: false, variant: 'ghost' },
        { label: options.okText || '确定', value: true, variant: options.danger ? 'danger' : 'primary' },
      ],
      dismissValue: false,
    });
  }

  prompt({ title, message = '', label = '', value = '', placeholder = '', maxLength = 24, okText = '确定' }) {
    const input = el('input', {
      attrs: { type: 'text', maxlength: maxLength, placeholder, value },
    });
    const state = { value };
    input.addEventListener('input', () => {
      state.value = input.value;
    });
    const body = el(
      'div',
      { className: 'field' },
      label ? el('span', { text: label }) : null,
      input,
    );
    return this.open({
      title,
      message,
      body,
      actions: [
        { label: '取消', value: false, variant: 'ghost' },
        { label: okText, value: true, variant: 'primary' },
      ],
      dismissValue: false,
    }).then((confirmed) => (confirmed ? state.value.trim() : null));
  }
}

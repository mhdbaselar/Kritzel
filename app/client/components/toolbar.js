import { board } from '../../shared/protocol.json';
import { byId, element } from './dom.js';

const names = ['white', 'black', 'red', 'green', 'blue', 'yellow', 'magenta', 'cyan'];

/**
 * Builds the palette and binds brush, tool and board history controls.
 * @param {function(Partial<import("../state/game-state.js").Brush>): void} select Updates the selected brush.
 * @param {function("clear"|"undo"): boolean} command Sends a board command after closing any active stroke.
 * @returns {function(import("../state/game-state.js").Brush, boolean, boolean): void} Synchronizes toolbar visibility, selection and undo availability.
 */
export function initToolbar(select, command) {
  const toolbar = byId('toolbar');
  const palette = byId('palette');
  const tools = [...byId('tools').querySelectorAll('button')];
  const size = byId('brush-size');
  const undo = byId('undo');
  const colors = [1, 2, 3, 4, 5, 6, 7, 0].map(color => {
    const button = element('button', 'swatch');
    button.type = 'button';
    button.dataset.color = color;
    button.dataset.labelKey = names[color];
    button.dataset.titleKey = names[color];
    button.style.setProperty('--swatch', board.colors[color]);
    button.addEventListener('click', () => select({ color }));
    return button;
  });
  palette.append(...colors);
  tools.forEach(button => button.addEventListener('click', () => select({ tool: button.dataset.tool })));
  size.addEventListener('change', () => select({ thickness: Number(size.value) }));
  byId('clear').addEventListener('click', () => command('clear'));
  undo.addEventListener('click', () => command('undo'));
  document.addEventListener('keydown', event => {
    if (toolbar.hidden || undo.disabled || event.defaultPrevented || event.isComposing || event.repeat ||
        !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'z') return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ||
        document.querySelector('dialog[open]')) return;
    if (command('undo')) event.preventDefault();
  });

  return (selected, canDraw, canUndo) => {
    toolbar.hidden = !canDraw;
    undo.disabled = !canDraw || !canUndo;
    for (const button of colors) button.setAttribute('aria-pressed', Number(button.dataset.color) === selected.color);
    for (const button of tools) button.setAttribute('aria-pressed', button.dataset.tool === selected.tool);
    size.value = selected.thickness;
  };
}

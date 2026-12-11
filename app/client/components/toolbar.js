import { board } from '../../shared/protocol.json';
import { byId, element } from './dom.js';

const names = ['white', 'black', 'red', 'green', 'blue', 'yellow', 'magenta', 'cyan'];

/**
 * Builds the palette and binds brush, tool and clear confirmation controls.
 * @param {function(Partial<import("../state/game-state.js").Brush>): void} select Updates the selected brush.
 * @param {function(): void} clear Requests a clear after confirmation.
 * @returns {Function} Synchronizes the toolbar visibility and selected controls.
 */
export function initToolbar(select, clear) {
  const palette = byId('palette');
  const tools = [...byId('tools').querySelectorAll('button')];
  const size = byId('brush-size');
  const dialog = byId('clear-dialog');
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
  byId('clear').addEventListener('click', () => {
    dialog.returnValue = '';
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'clear') clear();
  });

  return (selected, canDraw) => {
    byId('toolbar').hidden = !canDraw;
    if (!canDraw && dialog.open) dialog.close();
    for (const button of colors) button.setAttribute('aria-pressed', Number(button.dataset.color) === selected.color);
    for (const button of tools) button.setAttribute('aria-pressed', button.dataset.tool === selected.tool);
    size.value = selected.thickness;
  };
}

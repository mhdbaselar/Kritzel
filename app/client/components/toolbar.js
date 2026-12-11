import { board } from '../../shared/protocol.json';
import { byId, element } from './dom.js';

const names = ['white', 'black', 'red', 'green', 'blue', 'yellow', 'magenta', 'cyan'];

/**
 * Builds the palette and binds brush, tool and board history controls.
 * @param {function(Partial<import("../state/game-state.js").DrawingTools>): void} select Updates the selected brush and its settings.
 * @param {function("clear"|"undo"): boolean} command Sends a board command after closing any active stroke.
 * @param {import("../translations/index.js").Translator} translate Provides localized labels for the current tool.
 * @returns {function(import("../state/game-state.js").DrawingTools, boolean, boolean): void} Synchronizes toolbar visibility, selection and undo availability.
 */
export function initToolbar(select, command, translate) {
  const toolbar = byId('toolbar');
  const palette = byId('palette');
  const tools = [...byId('tools').querySelectorAll('button')];
  const size = byId('brush-size');
  const sizeControl = byId('brush-control');
  const sizeLabel = byId('brush-size-label');
  const preview = byId('brush-preview');
  const undo = byId('undo');
  let selectedTool;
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
  size.addEventListener('change', () => {
    const { tool, sizes } = selectedTool;
    const radius = Number(size.value);
    if (board.sizes[tool]?.includes(radius)) select({ sizes: { ...sizes, [tool]: radius } });
  });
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
    const { tool, sizes } = selected;
    sizeControl.hidden = !board.sizes[tool];
    if (!sizeControl.hidden) {
      if (size.dataset.tool !== tool) {
        size.replaceChildren(...board.sizes[tool].map(radius => new Option(`${radius} px`, radius)));
        size.dataset.tool = tool;
      }
      sizeLabel.textContent = translate(`${tool}Size`);
      size.value = sizes[tool];
      preview.style.setProperty('--brush-preview', `${5 + Math.sqrt(sizes[tool]) * 3}px`);
    }
    selectedTool = selected;
  };
}

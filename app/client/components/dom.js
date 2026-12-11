/**
 * @param {string} id Element ID in the persistent application document.
 * @returns {HTMLElement|null} Found element, or null.
 */
export const byId = id => document.getElementById(id);

/**
 * Creates a detached element and inserts the supplied content as text.
 * @param {string} tag HTML tag name.
 * @param {string} [className] CSS classes.
 * @param {string|number} [text] Plain text content.
 * @returns {HTMLElement} Newly created element.
 */
export function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

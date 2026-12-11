import de from './de.json';
import en from './en.json';

/** @typedef {function(string, Object<string, string|number>=): string} Translator */

const dictionaries = { de, en };

/**
 * Formats an interface string with an English and then key fallback.
 * @param {string} language UI language code.
 * @param {string} key Translation key.
 * @param {Object<string, string|number>} [values] Placeholder substitutions.
 * @returns {string} Localized text.
 */
export function translate(language, key, values = {}) {
  const message = (dictionaries[language] || en)[key] ?? en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (match, slot) => String(values[slot] ?? match));
}

/**
 * Updates the marked text and accessible names without replacing form elements.
 * @param {Document|Element} root DOM subtree to localize.
 * @param {string} language UI language code.
 */
export function localize(root, language) {
  const attributes = { i18n: 'textContent', placeholderKey: 'placeholder', labelKey: 'aria-label', altKey: 'alt', titleKey: 'title' };
  for (const [field, attribute] of Object.entries(attributes)) {
    const selector = field.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    for (const node of root.querySelectorAll(`[data-${selector}]`)) {
      const value = translate(language, node.dataset[field]);
      if (field === 'i18n') node.textContent = value;
      else node.setAttribute(attribute, value);
    }
  }
}

/**
 * @param {string} key Preference key, relative to the application namespace.
 * @param {string} [fallback=""] Default if storage is empty or unavailable.
 * @param {"localStorage"|"sessionStorage"} [storage="localStorage"] Browser storage scope.
 * @returns {string} Stored or fallback value.
 */
export function readPreference(key, fallback = '', storage = 'localStorage') {
  try {
    const preferences = globalThis[storage];
    const current = preferences.getItem(`kritzel.${key}`);
    const legacy = key === 'language' && storage === 'localStorage' ? preferences.getItem('preferredLanguage') : null;
    return current ?? legacy ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Stores a preference when browser storage is available.
 * @param {string} key Preference key.
 * @param {string} value Value to persist.
 * @param {"localStorage"|"sessionStorage"} [storage="localStorage"] Browser storage scope.
 */
export function savePreference(key, value, storage = 'localStorage') {
  try {
    globalThis[storage].setItem(`kritzel.${key}`, value);
  } catch {
    // The game still works when browser storage is disabled.
  }
}

const words = require('../data/new_words_german.json');

/**
 * Per-game pool of German words, independent of the client UI language.
 */
module.exports = class Dictionary {
  #words = [...new Set(words)];

  /**
   * Picks distinct options and refills the pool when it is too small.
   * @param {number} count Choice count, up to the number of unique words in the dictionary.
   * @returns {string[]} Options for the current drawer.
   */
  getWords(count) {
    if (this.#words.length < count) this.#words = [...new Set(words)];
    const choices = new Set();
    while (choices.size < count) {
      choices.add(this.#words[Math.floor(Math.random() * this.#words.length)]);
    }
    return [...choices];
  }

  /**
   * Removes a selected option from the current pool.
   * @param {string} word An option returned by getWords.
   */
  removeWord(word) {
    this.#words.splice(this.#words.indexOf(word), 1);
  }
};

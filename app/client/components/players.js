import { element } from './dom.js';

/**
 * Renders player names, roles and scores as safe text.
 * @param {HTMLElement} container Player list.
 * @param {import("../state/game-state.js").Player[]} players Current scoreboard.
 * @param {import("../translations/index.js").Translator} t Translator.
 */
export function renderPlayers(container, players, t) {
  container.replaceChildren(...players.map(player => {
    const row = element('li', 'player');
    const initial = Array.from(player.name.trim())[0]?.toLocaleUpperCase() || '?';
    const avatar = element('span', 'avatar', initial);
    avatar.setAttribute('aria-hidden', 'true');
    avatar.dataset.color = (initial.codePointAt(0) || 0) % 4;
    const profile = element('div', 'player-profile');
    profile.append(element('strong', '', player.name));
    const roles = [player.isHost && t('host'), player.isDrawer && t('drawer')].filter(Boolean);
    if (roles.length) profile.append(element('small', '', roles.join(' · ')));
    const score = element('span', 'player-score', player.points);
    score.setAttribute('aria-label', `${player.points} ${t('score')}`);
    row.append(avatar, profile, score);
    return row;
  }));
}

/**
 * Renders per-turn or final rankings.
 * @param {HTMLElement} container Results list.
 * @param {?Array<{name: string, points?: number, pointsAdded?: number}>} results Entries in server rank order.
 * @param {"points"|"pointsAdded"} field Score field to display.
 * @param {import("../translations/index.js").Translator} t Translator.
 */
export function renderScores(container, results, field, t) {
  container.replaceChildren(...(results || []).map((result, index) => {
    const row = element('li', 'score-row');
    const rank = element('span', 'rank', index + 1);
    const points = element('strong', 'result-points', `${field === 'pointsAdded' ? '+' : ''}${result[field]} ${t('score')}`);
    row.append(rank, element('span', 'result-name', result.name), points);
    return row;
  }));
}

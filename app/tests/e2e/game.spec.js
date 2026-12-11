const { test, expect } = require('@playwright/test');

const createRoom = async (page, username, room, code) => {
  await page.goto('/');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.getByLabel('Your name').fill(username);
  await page.getByRole('button', { name: 'Create a lobby' }).click();
  await page.getByLabel('Lobby name').fill(room);
  await page.getByLabel('Rounds', { exact: true }).fill('1');
  if (code) {
    await page.getByLabel('Visibility').selectOption('private');
    await page.locator('#create-form').getByLabel('Access code').fill(code);
  }
  await page.getByRole('button', { name: 'Create a lobby' }).click();
  await expect(page.getByRole('heading', { name: room })).toBeVisible();
};

const joinRoom = async (page, username, room, url = '/') => {
  await page.goto(url);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.getByLabel('Your name').fill(username);
  await page.getByRole('button', { name: 'Join a lobby' }).click();
  if (url === '/') await page.locator('.lobby-card').filter({ has: page.getByRole('heading', { name: room, exact: true }) }).getByRole('button', { name: 'Join', exact: true }).click();
};

async function pickWord(page) {
  const button = page.locator('#word-choices button').first();
  await expect(button).toBeVisible();
  const word = await button.textContent();
  await button.click();
  await expect(page.getByRole('button', { name: 'Pen', exact: true })).toBeVisible();
  return word;
}

async function chat(page, text, pressEnter = false) {
  const input = page.locator('#chat-input');
  await input.fill(text);
  if (pressEnter) await input.press('Enter');
  else await page.getByRole('button', { name: 'Send', exact: true }).click();
}

const pixel = (page, x, y) => page.locator('#canvas').evaluate((canvas, { x, y }) =>
  [...canvas.getContext('2d').getImageData(Math.floor(x * canvas.width / 600), Math.floor(y * canvas.height / 400), 1, 1).data], { x, y });
const drawing = page => page.locator('#canvas').evaluate(canvas => canvas.toDataURL());

const viewports = [
  [320, 568], [360, 640], [390, 844], [430, 932], [844, 390],
  [768, 1024], [1024, 768], [1366, 768], [1920, 1080]
];

async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('plays two turns across desktop and phone, including drawing, chat, resize and scores', async ({ browser, page, browserName }) => {
  const room = `Draw together ${browserName}`;
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' });
  try {
    const guest = await phone.newPage();
    let guestSocket;
    let insertLongChoice = true;
    await guest.routeWebSocket('**/ws', socket => {
      guestSocket = socket;
      const server = socket.connectToServer();
      server.onMessage(raw => {
        const message = JSON.parse(raw);
        if (insertLongChoice && message.type === 'wordChoicesList') {
          message.data[0] = 'Windschutzscheibe';
          insertLongChoice = false;
          socket.send(JSON.stringify(message));
        } else {
          socket.send(raw);
        }
      });
    });
    await createRoom(page, 'SuperLangerSpielname', room);
    await joinRoom(guest, 'Sami', room);
    await expect(guest.getByRole('heading', { name: room })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Start game' })).toBeHidden();
    await expect(page.locator('#room-players')).toContainText('Sami');
    await page.getByRole('button', { name: 'Start game' }).click();
    const word = await pickWord(page);
    const canvas = page.locator('#canvas');
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * .15, box.y + box.height * .25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .6, box.y + box.height * .25, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => pixel(guest, 210, 100)).toEqual([0, 0, 0, 255]);

    await page.getByLabel('Pen radius').selectOption('10');
    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await expect(page.getByLabel('Eraser radius')).toHaveValue('15');
    await page.getByLabel('Eraser radius').selectOption('25');
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await expect(page.getByLabel('Pen radius')).toHaveValue('10');
    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await expect(page.getByLabel('Eraser radius')).toHaveValue('25');
    await page.getByRole('button', { name: 'Blue', exact: true }).click();
    await canvas.click({ position: { x: box.width * .35, y: box.height * .25 } });
    await expect.poll(() => pixel(guest, 210, 100)).toEqual([255, 255, 255, 255]);
    await expect.poll(() => pixel(guest, 175, 100)).toEqual([0, 0, 0, 255]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => pixel(guest, 210, 100)).toEqual([0, 0, 0, 255]);

    await page.getByRole('button', { name: 'Red', exact: true }).click();
    await page.getByRole('button', { name: 'Fill', exact: true }).click();
    await canvas.click({ position: { x: 10, y: 10 } });
    await expect.poll(() => pixel(guest, 10, 10)).toEqual([255, 0, 0, 255]);
    await expect.poll(() => pixel(guest, 210, 100)).toEqual([0, 0, 0, 255]);

    await expect.poll(() => pixel(page, 10, 10)).toEqual([255, 0, 0, 255]);
    const beforeClear = await Promise.all([drawing(page), drawing(guest)]);
    await expect(guest.getByRole('button', { name: 'Clear canvas' })).toBeHidden();
    await expect(guest.getByRole('button', { name: 'Undo' })).toBeHidden();
    await page.getByRole('button', { name: 'Clear canvas' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => pixel(page, 10, 10)).toEqual([255, 255, 255, 255]);
    await expect.poll(() => pixel(guest, 210, 100)).toEqual([255, 255, 255, 255]);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await drawing(page)) === beforeClear[0]).toBe(true);
    await expect.poll(async () => (await drawing(guest)) === beforeClear[1]).toBe(true);

    await guest.locator('#chat-input').fill('Grüße 👋');
    for (const [width, height] of viewports) {
      await guest.setViewportSize({ width, height });
      await noOverflow(guest);
      await expect(guest.getByRole('timer')).toBeVisible();
      await expect(guest.locator('#game-prompt')).toContainText('SuperLangerSpielname');
      await expect(guest.locator('#game-hint')).toBeVisible();
      await expect(guest.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
      await expect(guest.locator('#chat-input')).toHaveValue('Grüße 👋');
      await expect.poll(() => pixel(guest, 210, 100)).toEqual([0, 0, 0, 255]);
    }
    await guest.setViewportSize({ width: 390, height: 844 });
    const draft = guest.locator('#chat-input');
    await draft.dispatchEvent('compositionstart');
    await draft.press('Enter');
    await expect(draft).toHaveValue('Grüße 👋');
    await expect(page.locator('#chat-feed')).not.toContainText('Grüße 👋');
    await draft.dispatchEvent('compositionend');
    await draft.press('Enter');
    await expect(page.locator('#chat-feed')).toContainText('Sami: Grüße 👋');
    await expect(guest.locator('#chat-feed').getByText('You: Grüße 👋')).toHaveCount(1);

    await chat(guest, word);
    await expect(guest.locator('#chat-feed')).toContainText('You guessed it!');
    await expect(page.locator('#round-scores')).toContainText('+150 Points');
    await expect(page.locator('#round-scores')).toContainText('+100 Points');

    await guest.locator('[data-nav="chat"]').click();
    await draft.focus();
    await guest.setViewportSize({ width: 320, height: 410 });
    await draft.fill('Draft for the next turn');
    await expect(draft).toBeInViewport();
    await expect(guest.locator('[data-nav="chat"]')).toHaveAttribute('aria-current', 'true');
    await expect(guest.getByRole('heading', { name: 'Pick a word' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Windschutzscheibe' })).toBeVisible();
    await noOverflow(guest);
    await expect(guest.locator('[data-nav="game"]')).toHaveAttribute('aria-current', 'true');
    await expect(guest.getByRole('heading', { name: 'Pick a word' })).toBeFocused();
    await guestSocket.close({ code: 4000, reason: 'Reconnect during word selection' });
    await expect(guest.getByText('Connection and lobby restored.', { exact: true })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Pick a word' })).toBeFocused();

    await guest.setViewportSize({ width: 320, height: 568 });
    const secondWord = await pickWord(guest);
    await guest.locator('[data-nav="chat"]').click();
    await expect(draft).toHaveValue('Draft for the next turn');
    await guest.locator('[data-nav="game"]').click();
    for (const [width, height] of [[320, 568], [844, 390]]) {
      await guest.setViewportSize({ width, height });
      await noOverflow(guest);
      const boardBox = await guest.locator('#canvas').boundingBox();
      expect(boardBox.width / boardBox.height).toBeCloseTo(1.5, 2);
      expect(boardBox.width).toBeGreaterThan(220);
      for (const name of ['Pen', 'Eraser', 'Fill', 'Undo', 'Clear canvas', 'Black']) {
        const box = await guest.getByRole('button', { name, exact: true }).boundingBox();
        expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
      }
    }
    await guest.setViewportSize({ width: 320, height: 568 });
    const undo = guest.getByRole('button', { name: 'Undo', exact: true });
    await expect(undo).toBeDisabled();
    const mobileBox = await guest.locator('#canvas').boundingBox();
    if (browserName === 'firefox') {
      await guest.mouse.click(mobileBox.x + mobileBox.width / 2, mobileBox.y + mobileBox.height / 2);
    } else {
      await guest.touchscreen.tap(mobileBox.x + mobileBox.width / 2, mobileBox.y + mobileBox.height / 2);
    }
    await expect.poll(() => pixel(page, 300, 200)).toEqual([0, 0, 0, 255]);
    await guest.getByRole('button', { name: 'Clear canvas' }).click();
    await expect.poll(() => pixel(page, 300, 200)).toEqual([255, 255, 255, 255]);
    await undo.click();
    await expect.poll(() => pixel(page, 300, 200)).toEqual([0, 0, 0, 255]);
    await guest.keyboard.press('Control+z');
    await expect.poll(() => pixel(page, 300, 200)).toEqual([255, 255, 255, 255]);
    await expect(undo).toBeDisabled();

    await chat(page, secondWord, true);
    await expect(page.getByRole('heading', { name: 'Game results' })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Game results' })).toBeVisible();
    await noOverflow(guest);
    await expect(guest.locator('#final-scores').getByText('250 Points')).toHaveCount(2);
    await guest.getByRole('button', { name: 'Back to waiting room' }).click();
    await guest.getByRole('button', { name: 'Leave lobby' }).click();
    await expect(guest.getByRole('heading', { name: 'Find a lobby' })).toBeVisible();
  } finally {
    await phone.close();
  }
});

test('keeps private invitations behind their access code and resumes the same room', async ({ browser, page, browserName }) => {
  const room = `Private club ${browserName}`;
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await createRoom(page, 'Mika', room, 'blue chalk');
  await page.getByRole('button', { name: 'Copy invite link' }).click();
  const link = await page.locator('#manual-link').inputValue();
  expect([...new URL(link).searchParams.keys()]).toEqual(['lobby']);
  expect(link).not.toContain('blue chalk');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  const visitor = await browser.newContext({ locale: 'en-US' });
  try {
    const guest = await visitor.newPage();
    let route;
    await guest.routeWebSocket('**/ws', ws => {
      route = ws;
      ws.connectToServer();
    });
    await joinRoom(guest, 'Jules', room, link);
    await expect(guest.getByRole('dialog')).toBeVisible();
    await guest.getByRole('dialog').getByLabel('Access code').fill('different');
    await guest.getByRole('dialog').getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByRole('dialog')).toContainText('Could not join');
    await guest.getByRole('dialog').getByLabel('Access code').fill('blue chalk');
    await guest.getByRole('dialog').getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByRole('heading', { name: room })).toBeVisible();

    await page.getByRole('button', { name: 'Start game' }).click();
    await pickWord(page);
    await page.locator('#canvas').click();
    await expect.poll(() => pixel(guest, 300, 200)).toEqual([0, 0, 0, 255]);
    await chat(guest, 'Before reconnect');
    await expect(page.locator('#chat-feed')).toContainText('Before reconnect');
    await route.close({ code: 4000, reason: 'Connection interrupted in test' });
    await expect(guest.getByText('Reconnecting', { exact: true }).or(guest.getByText('Connection interrupted', { exact: true }))).toBeVisible();
    await expect(guest.getByText('Connection and lobby restored.', { exact: true })).toBeVisible();
    await expect.poll(() => pixel(guest, 300, 200)).toEqual([0, 0, 0, 255]);
    await expect(guest.locator('#chat-feed').getByText('You: Before reconnect')).toHaveCount(1);
    await expect(guest.locator('#chat-input')).toBeEditable();
  } finally {
    await visitor.close();
  }
});

test('previews strokes before the server sees them and removes rejected or interrupted previews', async ({ browser, page, browserName }) => {
  const context = await browser.newContext({ locale: 'en-US' });
  let link;
  let hold = null;
  await page.routeWebSocket('**/ws', socket => {
    const server = socket.connectToServer();
    link = { socket, server };
    socket.onMessage(message => {
      if (hold && JSON.parse(message).messageType === 'drawAction') hold.push(message);
      else server.send(message);
    });
  });
  try {
    const guest = await context.newPage();
    const room = `Pending strokes ${browserName}`;
    await createRoom(page, 'Drawer', room);
    await joinRoom(guest, 'Viewer', room);
    await expect(page.locator('#room-players')).toContainText('Viewer');
    await page.getByRole('button', { name: 'Start game' }).click();
    await pickWord(page);
    const canvas = page.locator('#canvas');
    const box = await canvas.boundingBox();
    const black = [0, 0, 0, 255];
    const white = [255, 255, 255, 255];
    async function holdClick(x, color) {
      hold = [];
      await canvas.click({ position: { x: box.width * x / 600, y: box.height / 2 } });
      await expect.poll(() => hold.length).toBe(2);
      await expect.poll(() => pixel(page, x, 200)).toEqual(color);
    }
    function release(radius) {
      const frames = hold;
      hold = null;
      for (const raw of frames) {
        const request = JSON.parse(raw);
        if (radius && request.messageBody.sequence) request.messageBody.thickness = radius;
        link.server.send(JSON.stringify(request));
      }
    }

    await holdClick(300, black);
    expect(await pixel(guest, 300, 200)).toEqual(white);
    release();
    await expect.poll(() => pixel(guest, 300, 200)).toEqual(black);
    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await holdClick(300, white);
    expect(await pixel(guest, 300, 200)).toEqual(black);
    release();
    await expect.poll(() => pixel(guest, 300, 200)).toEqual(white);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => pixel(guest, 300, 200)).toEqual(black);

    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await holdClick(420, black);
    release(100);
    await expect.poll(() => pixel(page, 420, 200)).toEqual(white);
    expect(await pixel(guest, 420, 200)).toEqual(white);

    await holdClick(500, black);
    hold = null;
    await link.socket.close({ code: 4000, reason: 'Connection interrupted with pending preview' });
    await expect(page.getByText('Connection and lobby restored.', { exact: true })).toBeVisible();
    await expect.poll(() => pixel(page, 500, 200)).toEqual(white);
    await expect.poll(() => pixel(page, 300, 200)).toEqual(black);
  } finally {
    await context.close();
  }
});

test('home stays usable at every requested viewport and preserves name and language', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await noOverflow(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Draw. Guess. Laugh.');
    await expect(page.getByRole('button', { name: 'Join a lobby' })).toBeEnabled();
  }
  await page.getByLabel('Your name').fill('Hélène');
  await page.getByRole('button', { name: 'Join a lobby' }).click();
  await expect(page.getByRole('heading', { name: 'Find a lobby' })).toBeVisible();
  await page.getByLabel('Language').selectOption('de');
  await expect(page.getByRole('heading', { name: 'Lobbys entdecken' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Dein Name')).toHaveValue('Hélène');
});

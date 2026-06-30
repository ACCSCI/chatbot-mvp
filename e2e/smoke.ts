// Playwright E2E smoke test for the chatbot UI.
// - Loads http://localhost:3583
// - Verifies page renders (header, input, send button, examples, empty hint)
// - Clicks an example chip → expects assistant reply
// - Sends "remind me: standup meeting" via Enter key
// - Sends "calculate 12+8" via the Send button
// - Verifies each tool call appears as a tool-event block
// - Reloads and confirms the page is still healthy
// - Captures screenshots at each interesting moment
//
// IMPORTANT: by default screenshots are written OUTSIDE the project
// root (C:/Users/ACCSCI/AppData/Local/Temp/chatbot-mvp-shots) so that
// Flue's in-memory Vite source watcher does not treat them as source
// changes and reload the dev server (which interrupts in-flight
// requests). To write into the project (e.g. for repo docs), set
// SHOTS_DIR=./docs/screenshots AND stop the dev server first, or use
// a separate worktree.
//
// Usage:
//   pnpm dev                # in one terminal
//   pnpm e2e                # in another
//
//   SHOTS_DIR=./docs/screenshots pnpm e2e   # write into project (dev server must be stopped)

import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = 'http://localhost:3583';
// IMPORTANT: write screenshots OUTSIDE the project root so Flue's
// in-memory Vite source watcher does not treat them as source changes
// and reload the dev server (which interrupts in-flight requests).
const SHOTS = process.env.SHOTS_DIR ?? 'C:/Users/ACCSCI/AppData/Local/Temp/chatbot-mvp-shots';

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 900, height: 800 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
      console.error('[browser console]', msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
    console.error('[browser pageerror]', err.message);
  });

  console.log('1. Loading', BASE);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('header h1', { timeout: 5000 });

  await page.screenshot({ path: join(SHOTS, '01-initial-load.png'), fullPage: true });
  console.log('   saved 01-initial-load.png');

  // Verify header / meta / empty hint
  const meta = await page.textContent('#meta');
  console.log('   meta text:', meta);
  if (!meta || !meta.includes('ready')) throw new Error('Header did not show "ready"');

  const emptyHint = await page.textContent('#empty');
  console.log('   empty hint:', emptyHint);
  if (!emptyHint || !emptyHint.includes('输入消息')) {
    throw new Error('Empty hint not shown on initial load');
  }

  const exampleCount = await page.locator('.examples span[data-q]').count();
  console.log('   example chips:', exampleCount);
  if (exampleCount < 3) throw new Error('Expected at least 3 example chips');

  // ---- Turn 1: click the first example chip
  console.log('\n2. Clicking first example chip ("what time is it now")');
  await page.locator('.examples span[data-q]').first().click();
  // Wait for the assistant bubble to appear and become non-empty
  await page.waitForFunction(() => {
    const last = document.querySelectorAll('.msg.assistant .bubble');
    return last.length >= 1 && (last[last.length - 1].textContent || '').trim().length > 0;
  }, { timeout: 15000 });
  // Diagnostic: log what's actually in the DOM right after send resolves
  const diag1 = await page.evaluate(() => {
    return {
      assistantCount: document.querySelectorAll('.msg.assistant .bubble').length,
      toolEventCount: document.querySelectorAll('.tool-event').length,
      lastAssistantText: document.querySelector('.msg.assistant .bubble:last-child')?.textContent?.slice(0, 80),
    };
  });
  console.log('   diagnostic after send():', diag1);
  // Give the async tool-trail fetch a moment to settle
  await page.waitForTimeout(2000);
  const diag2 = await page.evaluate(() => {
    return {
      assistantCount: document.querySelectorAll('.msg.assistant .bubble').length,
      toolEventCount: document.querySelectorAll('.tool-event').length,
    };
  });
  console.log('   diagnostic 2s later:', diag2);
  await page.screenshot({ path: join(SHOTS, '02-after-time.png'), fullPage: true });
  console.log('   saved 02-after-time.png');

  const timeText = await page.locator('.msg.assistant .bubble').last().textContent();
  console.log('   assistant says:', timeText?.slice(0, 120));
  if (!timeText || !timeText.toLowerCase().includes('tool result')) {
    throw new Error('Expected assistant to mention "Tool result" after time query');
  }

  // Verify empty hint is gone
  const emptyAfterFirst = await page.locator('#empty').count();
  if (emptyAfterFirst !== 0) throw new Error('Empty hint should be removed after first message');

  // Verify at least one tool-event block was rendered
  const toolEventsAfter1 = await page.locator('.tool-event').count();
  console.log('   tool-event blocks after turn 1:', toolEventsAfter1);
  if (toolEventsAfter1 < 1) throw new Error('Expected at least 1 tool-event block after time query');

  // ---- Turn 2: type and press Enter
  console.log('\n3. Sending "remind me: standup meeting" via Enter');
  await page.fill('#input', 'remind me: standup meeting');
  await page.press('#input', 'Enter');
  await page.waitForFunction(() => {
    const list = Array.from(document.querySelectorAll('.msg.assistant .bubble'));
    return list.length >= 2 && (list[list.length - 1].textContent || '').includes('standup meeting');
  }, { timeout: 15000 });
  await page.screenshot({ path: join(SHOTS, '03-after-todo.png'), fullPage: true });
  console.log('   saved 03-after-todo.png');

  // ---- Turn 3: type and click Send button
  console.log('\n4. Sending "calculate 12+8" via Send button');
  await page.fill('#input', 'calculate 12+8');
  await page.click('#send');
  await page.waitForFunction(() => {
    const list = Array.from(document.querySelectorAll('.msg.assistant .bubble'));
    return list.length >= 3 && (list[list.length - 1].textContent || '').includes('Tool result');
  }, { timeout: 15000 });
  await page.screenshot({ path: join(SHOTS, '04-after-calc.png'), fullPage: true });
  console.log('   saved 04-after-calc.png');

  // ---- Verify multi-turn: 3 user + 3 assistant bubbles
  const userCount = await page.locator('.msg.user').count();
  const assistantCount = await page.locator('.msg.assistant').count();
  const toolEventCount = await page.locator('.tool-event').count();
  console.log(`   total: user=${userCount}, assistant=${assistantCount}, tool-events=${toolEventCount}`);
  if (userCount !== 3 || assistantCount !== 3) {
    throw new Error(`Expected 3 user + 3 assistant bubbles; got user=${userCount}, assistant=${assistantCount}`);
  }
  if (toolEventCount < 3) {
    throw new Error(`Expected at least 3 tool-event blocks; got ${toolEventCount}`);
  }

  // ---- Reload + ensure still healthy
  console.log('\n5. Reloading page');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('header h1');
  await page.screenshot({ path: join(SHOTS, '05-after-reload.png'), fullPage: true });
  console.log('   saved 05-after-reload.png');

  // ---- Final: console error check
  console.log('\n6. Console error check');
  console.log(`   console errors: ${consoleErrors.length}, page errors: ${pageErrors.length}`);
  if (consoleErrors.length > 0) {
    console.error('   console errors:', consoleErrors);
  }
  if (pageErrors.length > 0) {
    throw new Error(`Uncaught page errors: ${pageErrors.join('; ')}`);
  }

  await browser.close();
  console.log('\nE2E PASS');
}

main().catch((err) => {
  console.error('\nE2E FAIL:', err);
  process.exit(1);
});
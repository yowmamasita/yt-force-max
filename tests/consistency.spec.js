// @ts-check
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function readFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf-8');
}

function loadCore() {
  const src = readFile('src/core.js');
  const wrapper = src + `\n__exports = { ITAG_DB, QUALITY_LABELS, QUALITY_KEYS, createYTForceMax };`;
  const sandbox = { __exports: null };
  vm.runInNewContext(wrapper, sandbox);
  return sandbox.__exports;
}

test.describe('Cross-file consistency', () => {
  test('popup quality option values match core.js QUALITY_KEYS', () => {
    const { QUALITY_KEYS } = loadCore();
    const popupHtml = readFile('extension/popup/popup.html');

    // Extract option values from the quality select only (between id="quality" and </select>)
    const qualitySelect = popupHtml.match(/<select id="quality">([\s\S]*?)<\/select>/)?.[1] ?? '';
    const valueMatches = [...qualitySelect.matchAll(/<option\s+value="([^"]+)"/g)];
    const popupValues = valueMatches.map((m) => m[1]);

    expect(popupValues.length).toBe(QUALITY_KEYS.length);
    expect(popupValues).toEqual(QUALITY_KEYS);
  });

  test('popup quality option text matches core.js QUALITY_LABELS', () => {
    const { QUALITY_LABELS } = loadCore();
    const popupHtml = readFile('extension/popup/popup.html');

    // Extract option text from the quality select only
    const qualitySelect = popupHtml.match(/<select id="quality">([\s\S]*?)<\/select>/)?.[1] ?? '';
    const optionMatches = [...qualitySelect.matchAll(/<option\s+value="([^"]+)">([^<]+)<\/option>/g)];
    for (const [, value, text] of optionMatches) {
      expect(text, `label for ${value}`).toBe(QUALITY_LABELS[value]);
    }
  });

  test('MSG_PREFIX and MSG keys match between content-script.js and extension-page.js', () => {
    const contentScript = readFile('extension/src/content-script.js');
    const extensionPage = readFile('src/extension-page.js');

    // Extract MSG_PREFIX
    const prefixRe = /const MSG_PREFIX = '([^']+)'/;
    const csPrefix = contentScript.match(prefixRe)?.[1];
    const epPrefix = extensionPage.match(prefixRe)?.[1];
    expect(csPrefix).toBeTruthy();
    expect(csPrefix).toBe(epPrefix);

    // Extract MSG keys
    const msgKeysRe = /const MSG = \{([^}]+)\}/s;
    const extractKeys = (src) => {
      const block = src.match(msgKeysRe)?.[1] ?? '';
      return [...block.matchAll(/(\w+):/g)].map((m) => m[1]).sort();
    };
    expect(extractKeys(contentScript)).toEqual(extractKeys(extensionPage));
  });

  test('DEFAULTS blocks match between popup.js and content-script.js', () => {
    const popupJs = readFile('extension/popup/popup.js');
    const contentScript = readFile('extension/src/content-script.js');

    const defaultsRe = /const DEFAULTS = \{([^}]+)\}/s;

    const extractDefaults = (src) => {
      const block = src.match(defaultsRe)?.[1] ?? '';
      // Normalize whitespace for comparison
      return block.replace(/\s+/g, ' ').trim();
    };

    expect(extractDefaults(popupJs)).toBe(extractDefaults(contentScript));
  });

  test('manifest content_scripts match desktop, mobile and Music', () => {
    const manifest = JSON.parse(readFile('extension/manifest.json'));
    for (const cs of manifest.content_scripts) {
      expect(cs.matches).toContain('*://www.youtube.com/*');
      expect(cs.matches).toContain('*://m.youtube.com/*');
      expect(cs.matches).toContain('*://music.youtube.com/*');
    }
  });

  test('userscript @match includes desktop, mobile and Music', () => {
    const userscript = readFile('src/userscript-head.js');
    expect(userscript).toContain('@match        *://www.youtube.com/*');
    expect(userscript).toContain('@match        *://m.youtube.com/*');
    expect(userscript).toContain('@match        *://music.youtube.com/*');
  });

  test('source templates still contain // @include core.js marker', () => {
    const templates = ['src/extension-page.js', 'src/userscript-head.js'];
    for (const tpl of templates) {
      const content = readFile(tpl);
      expect(content, `${tpl} contains @include marker`).toContain('// @include core.js');
    }
  });
});

test('Playwright has a Chromium download for the E2E runner', () => {
  const { execFileSync } = require('node:child_process');
  const job = readFile('.github/workflows/ci.yml').split('\n  e2e:')[1];
  const runner = job.match(/runs-on:\s*ubuntu-([\d.]+|latest)/)?.[1];
  // Replay the platform used by ubuntu-latest when the installer failed.
  const observed = readFile('tests/fixtures/ci-49036648312.txt').match(/ubuntu[\d.]+-x64/)?.[0];
  const platform = runner === 'latest' ? observed : `ubuntu${runner}-x64`;
  expect(platform).toMatch(/^ubuntu\d+\.\d+-x64$/);

  const cli = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'cli.js');
  const plan = execFileSync(process.execPath, [cli, 'install', 'chromium', '--dry-run'], {
    env: { ...process.env, PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: platform },
    encoding: 'utf8',
  });
  // Unsupported platforms still print install locations and exit successfully.
  expect(plan.split('\n\n')[0]).toMatch(/Download url:\s+https:/i);
});

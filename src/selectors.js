import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_SELECTORS = {
  calibratedAt: null,
  notes: 'Selector bilingual (English & Indonesian) terkalibrasi untuk Google Flow.',
  promptInput: [
    'div[aria-label="Apa yang ingin Anda buat?"]',
    'div[aria-label="What do you want to create?"]',
    '[contenteditable="true"][role="textbox"]',
    'textarea[placeholder*="prompt" i]',
    'textarea[aria-label*="prompt" i]',
    'textarea',
  ],
  generateButton: [
    'button[aria-label="Mulai pembuatan"]',
    'button[aria-label="Start generation"]',
    'button[type="submit"][aria-label*="generation" i]',
    'button[type="submit"][aria-label*="pembuatan" i]',
    'button[type="submit"]:has-text("arrow_forward")',
    'button[aria-label*="Generate" i]',
    'button[type="submit"]',
  ],
  settingsButton: [
    'button[aria-label="Pemicu setelan"]',
    'button[aria-label="Settings trigger"]',
    'button[aria-label*="Pemicu setelan" i]',
    'button[aria-label*="Settings trigger" i]',
  ],
  flowAgentToggle: [
    'button[aria-label="Agen Flow"]',
    'button[aria-label="Flow Agent"]',
  ],
  addIngredientsButton: [
    'button[aria-label="Tambahkan bahan ke kotak perintah"]',
    'button[aria-label="Add ingredients to the prompt box"]',
  ],
  settingsPopover: [
    '.cdk-overlay-pane',
    '[role="dialog"]',
    '[role="menu"]',
    '[data-radix-popper-content-wrapper]',
  ],
  startFrameFileInput: [
    'input[type="file"][accept*="image" i]',
    'input[type="file"]',
  ],
  startFrameTrigger: [
    'button[aria-label="Tambahkan bahan ke kotak perintah"]',
    'button[aria-label="Add ingredients to the prompt box"]',
    'button[aria-label*="Start frame" i]',
    'button[aria-label*="First frame" i]',
    'button:has-text("Start")',
    'button:has-text("Add frame")',
  ],
  videoElements: [
    'video[src]',
    'video source[src]',
    'video',
  ],
  downloadButton: [
    'button[aria-label*="Download" i]',
    'button[aria-label*="Unduh" i]',
    'a[download]',
    '[role="menuitem"]:has-text("Download")',
    '[role="menuitem"]:has-text("Unduh")',
    'button:has-text("Download")',
    'button:has-text("Unduh")',
  ],
  moreOptionsOnCard: [
    'button[aria-label*="More" i]',
    'button[aria-label*="Opsi lainnya" i]',
    'button[aria-label*="Menu" i]',
  ],
};

export async function loadSelectors(dataDir) {
  const filePath = path.join(dataDir, 'selectors.json');
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_SELECTORS };
    // Merge user-discovered selectors with bilingual defaults so switching EN <-> ID accounts never breaks
    for (const key of Object.keys(DEFAULT_SELECTORS)) {
      if (Array.isArray(DEFAULT_SELECTORS[key])) {
        const customList = Array.isArray(parsed[key]) ? parsed[key] : [];
        merged[key] = Array.from(new Set([...customList, ...DEFAULT_SELECTORS[key]]));
      } else if (parsed[key] !== undefined) {
        merged[key] = parsed[key];
      }
    }
    return merged;
  } catch {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(DEFAULT_SELECTORS, null, 2), 'utf8');
    return { ...DEFAULT_SELECTORS };
  }
}

export async function saveSelectors(dataDir, selectors) {
  const filePath = path.join(dataDir, 'selectors.json');
  await fs.mkdir(dataDir, { recursive: true });
  const merged = {
    ...DEFAULT_SELECTORS,
    ...selectors,
    calibratedAt: new Date().toISOString(),
  };
  await fs.writeFile(filePath, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

/**
 * Given a DOM inspection snapshot from the live Google Flow page (English OR Indonesian),
 * ranks and prepends high-confidence selectors automatically.
 */
export function suggestSelectorsFromInspection(inspection, current) {
  const updated = structuredClone(current);
  const prependUnique = (key, selector) => {
    if (!selector) return;
    if (!Array.isArray(updated[key])) updated[key] = [];
    updated[key] = [selector, ...updated[key].filter((s) => s !== selector)];
  };

  for (const el of inspection.elements || []) {
    const label = `${el.ariaLabel || ''} ${el.text || ''} ${el.placeholder || ''}`.toLowerCase().trim();

    if (
      (el.tag === 'textarea' || el.contentEditable) &&
      (label.includes('what do you want to create') ||
        label.includes('apa yang ingin anda buat') ||
        label.includes('prompt') ||
        label.includes('describe') ||
        el.rect?.width > 240)
    ) {
      prependUnique('promptInput', el.bestSelector);
    }

    if (el.tag === 'input' && el.type === 'file') {
      prependUnique('startFrameFileInput', el.bestSelector);
    }

    if (el.tag === 'button' || el.role === 'button') {
      if (
        label.includes('start generation') ||
        label.includes('mulai pembuatan') ||
        (el.type === 'submit' && label.includes('arrow_forward'))
      ) {
        prependUnique('generateButton', el.bestSelector);
      }
      if (label.includes('settings trigger') || label.includes('pemicu setelan')) {
        prependUnique('settingsButton', el.bestSelector);
      }
      if (label.includes('flow agent') || label.includes('agen flow')) {
        prependUnique('flowAgentToggle', el.bestSelector);
      }
      if (
        label.includes('add ingredients to the prompt box') ||
        label.includes('tambahkan bahan ke kotak perintah')
      ) {
        prependUnique('addIngredientsButton', el.bestSelector);
      }
      if (/(start frame|first frame|add frame|upload frame|bingkai awal)/i.test(label)) {
        prependUnique('startFrameTrigger', el.bestSelector);
      }
      if (/(download|unduh)/i.test(label) && !label.includes('didownload')) {
        prependUnique('downloadButton', el.bestSelector);
      }
    }
  }

  return updated;
}

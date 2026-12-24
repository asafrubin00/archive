// Opens the Archive's quick-add window with what you've highlighted, or the page you're on.
// Using your own copy of the Archive? Change this address.
const ARCHIVE = 'https://archive-stanfield.vercel.app';
const W = 460, H = 660;

async function selectionIn(tab) {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection() || '') });
    return r?.result || '';
  } catch {
    return ''; // Chrome's own pages and the like can't be read
  }
}

async function open(tab, selection) {
  const web = !!tab?.url && /^https?:/.test(tab.url);
  const s = selection ?? (web ? await selectionIn(tab) : '');
  const q = new URLSearchParams({ q: s.trim().slice(0, 300), t: web ? (tab.title || '').slice(0, 300) : '', u: web ? tab.url.slice(0, 600) : '' });
  const opts = { url: `${ARCHIVE}/quick?${q}`, type: 'popup', width: W, height: H };
  // Near the top right of the current window; if that's off-screen (e.g. a second monitor), let Chrome place it.
  const win = await chrome.windows.getCurrent().catch(() => null);
  const where = win?.left != null ? { left: Math.max(0, win.left + win.width - W - 40), top: win.top + 90 } : {};
  return chrome.windows.create({ ...opts, ...where }).catch(() => chrome.windows.create(opts));
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'sel', title: 'Add “%s” to Archive', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'page', title: 'Add something from this page to Archive', contexts: ['page'] });
});
chrome.action.onClicked.addListener((tab) => open(tab));
chrome.contextMenus.onClicked.addListener((info, tab) => open(tab, info.menuItemId === 'sel' ? info.selectionText || '' : undefined));

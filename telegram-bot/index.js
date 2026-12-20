// ArzPulse Telegram Bot Worker — resilient edition (Cloudflare Workers, no dependencies).
// Deploy this file to the existing `arzpulse-bot` Worker. Keep ../worker/index.js as
// the separate market-data updater Worker; do not replace that updater with this file.
'use strict';

const DATA_URL = 'https://mehrdadmb2.github.io/ArzPulse/data/latest.json';
const HISTORY_BASE = 'https://mehrdadmb2.github.io/ArzPulse/data/history/';
const QUICKCHART_API = 'https://quickchart.io/chart';
const DEFAULT_STALE_MINUTES = 15;
const MAX_HISTORY_DAYS = 30;
const MAX_CHANNELS = 50;
const TELEGRAM_TEXT_LIMIT = 3800;
// Keep a normal webhook task comfortably below Cloudflare waitUntil’s post-response window.
const QUICKCHART_TIMEOUT_MS = 7500;
const HTTP_TIMEOUT_MS = 3500;
const REFRESH_LOCK_KEY = 'bot:refresh-lock:v1';
const REFRESH_LOCK_SECONDS = 240;
const CHANNELS_KEY = 'channels'; // Keep the existing KV key for backwards compatibility.
const CHAT_SETTINGS_KEY = 'chat:settings:v1'; // Per-chat number, currency and scheduled-digest preferences.
const ALERT_SUBSCRIBERS_KEY = 'alerts:subscribers:v1';
const ALERT_STATE_KEY = 'alerts:state:v2'; // Consolidated rolling state reduces KV writes on each five-minute tick.
const ALERT_SNAPSHOT_KEY = 'alerts:last-snapshot:v1'; // Read only for one-time legacy migration.
const ALERT_HISTORY_KEY = 'alerts:history:v1'; // Read only for one-time legacy migration.
const ALERT_COOLDOWNS_KEY = 'alerts:cooldowns:v1';
const MAX_ALERT_RECIPIENTS = 100;
const ALERT_MAX_EVENTS_PER_RUN = 6;
const ALERT_SNAPSHOT_MAX_AGE_MS = 20 * 60 * 1000;
const GLOBAL_CRYPTOS = ['BTC','ETH','BNB','SOL','XRP','ADA','DOGE','TRX','LINK','AVAX','DOT','LTC','BCH','SHIB','UNI','NEAR','SUI','XLM','ETC','ATOM','APT','FIL','ARB','OP','HBAR','INJ','AAVE','PEPE'];
const STOCK_SYMBOLS = ['AAPL','MSFT','NVDA','TSLA','AMZN','GOOGL','META','AVGO','AMD','ORCL','PLTR','COIN','SPCX'];
const FOREX_SYMBOLS = ['EURUSD','GBPUSD','USDJPY','USDCHF','USDCAD','AUDUSD','NZDUSD','USDTRY','EURGBP','EURJPY','GBPJPY','USDCNH'];
const INDEX_SYMBOLS = ['SP500','NASDAQ','DOW','RUSSELL2000','VIX','DXY','NIKKEI','FTSE100','DAX','HANGSENG','US10Y'];
const COMMODITY_SYMBOLS = ['BRENT','WTI','XAUUSD','SILVER','NATGAS','COPPER','PLATINUM','PALLADIUM'];
const GLOBAL_CRYPTO_NAMES = { BTC:'بیت‌کوین', ETH:'اتریوم', BNB:'بایننس کوین', SOL:'سولانا', XRP:'ریپل', ADA:'کاردانو', DOGE:'دوج‌کوین', TRX:'ترون', LINK:'چین‌لینک', AVAX:'آوالانچ', DOT:'پولکادات', LTC:'لایت‌کوین', BCH:'بیت‌کوین کش', SHIB:'شیبا اینو', UNI:'یونی‌سواپ', NEAR:'نیر', SUI:'سویی', XLM:'استلار', ETC:'اتریوم کلاسیک', ATOM:'کازموس', APT:'آپتوس', FIL:'فایل‌کوین', ARB:'آربیتروم', OP:'آپتیمیسم', HBAR:'هدرا', INJ:'اینجکتیو', AAVE:'آوه', PEPE:'پپه' };

const COLORS = {
  BTC: { line: '#f7931a', fill: 'rgba(247,147,26,0.18)', name: 'Bitcoin', fa: 'بیت‌کوین' },
  ETH: { line: '#627eea', fill: 'rgba(98,126,234,0.18)', name: 'Ethereum', fa: 'اتریوم' },
  USDT: { line: '#26a17b', fill: 'rgba(38,161,123,0.18)', name: 'Tether', fa: 'تتر' },
  NOT: { line: '#a855f7', fill: 'rgba(168,85,247,0.18)', name: 'Notcoin', fa: 'نات‌کوین' },
  GOLD: { line: '#fbbf24', fill: 'rgba(251,191,36,0.18)', name: '18K Gold', fa: 'طلای ۱۸ عیار' },
  DOLLAR: { line: '#34d399', fill: 'rgba(52,211,153,0.18)', name: 'Dollar / USDT', fa: 'دلار / تتر' },
  BNB:{line:'#f3ba2f',fill:'rgba(243,186,47,0.18)',name:'BNB Chain',fa:'بایننس کوین'}, SOL:{line:'#916cff',fill:'rgba(145,108,255,0.18)',name:'Solana',fa:'سولانا'},
  XRP:{line:'#52beeb',fill:'rgba(82,190,235,0.18)',name:'XRP',fa:'ریپل'}, ADA:{line:'#306fdb',fill:'rgba(48,111,219,0.18)',name:'Cardano',fa:'کاردانو'}, DOGE:{line:'#c5a45e',fill:'rgba(197,164,94,0.18)',name:'Dogecoin',fa:'دوج‌کوین'},
  TRX:{line:'#ef3a4d',fill:'rgba(239,58,77,0.18)',name:'TRON',fa:'ترون'}, LINK:{line:'#3068d6',fill:'rgba(48,104,214,0.18)',name:'Chainlink',fa:'چین‌لینک'}, AVAX:{line:'#e84154',fill:'rgba(232,65,84,0.18)',name:'Avalanche',fa:'آوالانچ'}, DOT:{line:'#e64199',fill:'rgba(230,65,153,0.18)',name:'Polkadot',fa:'پولکادات'}, LTC:{line:'#a4b2c0',fill:'rgba(164,178,192,0.18)',name:'Litecoin',fa:'لایت‌کوین'}, BCH:{line:'#86c46c',fill:'rgba(134,196,108,0.18)',name:'Bitcoin Cash',fa:'بیت‌کوین کش'}, SHIB:{line:'#f37084',fill:'rgba(243,112,132,0.18)',name:'Shiba Inu',fa:'شیبا اینو'},
  UNI:{line:'#ff007a',fill:'rgba(255,0,122,0.18)',name:'Uniswap',fa:'یونی‌سواپ'}, NEAR:{line:'#5bc8bc',fill:'rgba(91,200,188,0.18)',name:'NEAR Protocol',fa:'نیر'}, SUI:{line:'#58acff',fill:'rgba(88,172,255,0.18)',name:'Sui',fa:'سویی'}, XLM:{line:'#756feb',fill:'rgba(117,111,235,0.18)',name:'Stellar',fa:'استلار'}, ETC:{line:'#3e70aa',fill:'rgba(62,112,170,0.18)',name:'Ethereum Classic',fa:'اتریوم کلاسیک'}, ATOM:{line:'#62a4dd',fill:'rgba(98,164,221,0.18)',name:'Cosmos',fa:'کازموس'}, APT:{line:'#42abf4',fill:'rgba(66,171,244,0.18)',name:'Aptos',fa:'آپتوس'}, FIL:{line:'#0085ff',fill:'rgba(0,133,255,0.18)',name:'Filecoin',fa:'فایل‌کوین'}, ARB:{line:'#2b74dc',fill:'rgba(43,116,220,0.18)',name:'Arbitrum',fa:'آربیتروم'}, OP:{line:'#ff0420',fill:'rgba(255,4,32,0.18)',name:'Optimism',fa:'آپتیمیسم'}, HBAR:{line:'#8259d6',fill:'rgba(130,89,214,0.18)',name:'Hedera',fa:'هدرا'}, INJ:{line:'#00b3ff',fill:'rgba(0,179,255,0.18)',name:'Injective',fa:'اینجکتیو'}, AAVE:{line:'#b055cf',fill:'rgba(176,85,207,0.18)',name:'Aave',fa:'آوه'}, PEPE:{line:'#43b581',fill:'rgba(67,181,129,0.18)',name:'Pepe',fa:'پپه'}
};

const recentUpdateIds = new Map();

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function html(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function numeric(value) {
  if (typeof value === 'string') value = value.replace(/,/g, '').trim();
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function positive(value) { return Number.isFinite(Number(value)) && Number(value) > 0; }

function formatNumber(value, maximumFractionDigits = 2, style = 'fa') {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const locale = style === 'en' ? 'en-US' : 'fa-IR';
  return number.toLocaleString(locale, { maximumFractionDigits, useGrouping: true });
}

function toEnglishDigits(value) {
  return String(value ?? '').replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/٬/g, ',').replace(/٫/g, '.');
}

function toPersianDigits(value) {
  return String(value ?? '').replace(/[0-9]/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])
    .replace(/,/g, '٬').replace(/\.(?=\d)/g, '٫');
}

function applyNumberFormat(value, style = 'fa') {
  // Persian is already the renderer default. Only convert the rendered output
  // when a chat explicitly selects English digits; do not mutate symbols like US10Y.
  return style === 'en' ? toEnglishDigits(value) : String(value ?? '');
}

function formatPrice(value) {
  return positive(value) ? formatNumber(value, 2) : '—';
}

// Local market prices are stored in IRR. Derive an approximate USD value from
// the same snapshot's USDT/IRR quote; never label the conversion as an official FX rate.
function getUsdtIrrRate(data) {
  const rate = numeric(data?.usdtPrice || data?.dollarPrice || data?.prices?.USDT?.bestSell);
  return positive(rate) ? rate : 0;
}

function usdFractionDigits(amount) {
  if (amount >= 1000) return 2;
  if (amount >= 1) return 4;
  if (amount >= 0.01) return 6;
  if (amount >= 0.0001) return 8;
  return 10;
}

function formatUsd(value, usdtIrrRate, numberFormat = 'fa') {
  const amount = numeric(value);
  if (!positive(amount) || !positive(usdtIrrRate)) return '—';
  const usd = amount / usdtIrrRate;
  return `$${formatNumber(usd, usdFractionDigits(usd), numberFormat)}`;
}

function formatDualPrice(value, usdtIrrRate, numberFormat = 'fa') {
  if (!positive(value)) return '—';
  const usd = formatUsd(value, usdtIrrRate, numberFormat);
  return `${formatPrice(value)} IRR${usd !== '—' ? `  |  ${usd}` : ''}`;
}

function normalizeDisplaySettings(settings = {}) {
  const numberFormat = ['fa', 'en'].includes(settings.numberFormat) ? settings.numberFormat : 'fa';
  const currency = ['usd', 'irr', 'irt', 'dual'].includes(settings.currency) ? settings.currency : 'dual';
  return { ...settings, numberFormat, currency };
}

function formatLocalAmount(value, data, settings = {}) {
  const amount = numeric(value);
  if (!positive(amount)) return '—';
  const prefs = normalizeDisplaySettings(settings);
  const rate = getUsdtIrrRate(data);
  if (prefs.currency === 'usd') return formatUsd(amount, rate, prefs.numberFormat);
  if (prefs.currency === 'irr') return `${formatNumber(amount, 0, prefs.numberFormat)} ریال`;
  if (prefs.currency === 'irt') return `${formatNumber(amount / 10, 0, prefs.numberFormat)} تومان`;
  const usd = formatUsd(amount, rate, prefs.numberFormat);
  return `${formatNumber(amount, 0, prefs.numberFormat)} ریال${usd !== '—' ? ` · ${usd}` : ''}`;
}

function formatSecurityAmount(usdValue, data, settings = {}) {
  const amount = numeric(usdValue);
  if (!positive(amount)) return '—';
  const prefs = normalizeDisplaySettings(settings);
  const rate = getUsdtIrrRate(data);
  const usd = `$${formatNumber(amount, usdFractionDigits(amount), prefs.numberFormat)}`;
  if (prefs.currency === 'usd' || !positive(rate)) return usd;
  const irr = amount * rate;
  if (prefs.currency === 'irr') return `${formatNumber(irr, 0, prefs.numberFormat)} ریال`;
  if (prefs.currency === 'irt') return `${formatNumber(irr / 10, 0, prefs.numberFormat)} تومان`;
  return `${usd} · ${formatNumber(irr, 0, prefs.numberFormat)} ریال`;
}

function parseIntervalMinutes(value) {
  const normalized = String(value || '').trim().toLowerCase()
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
  const match = normalized.match(/^(?:every\s*)?(\d+)\s*(m|min|mins|minute|minutes|دقیقه|h|hr|hrs|hour|hours|ساعت|d|day|days|روز)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multiplier = ['h','hr','hrs','hour','hours','ساعت'].includes(unit) ? 60 : ['d','day','days','روز'].includes(unit) ? 1440 : 1;
  const minutes = amount * multiplier;
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440 && minutes % 5 === 0 ? minutes : null;
}

function formatInterval(minutes) {
  if (minutes % 1440 === 0) return `${formatNumber(minutes / 1440, 0)} روز`;
  if (minutes % 60 === 0) return `${formatNumber(minutes / 60, 0)} ساعت`;
  return `${formatNumber(minutes, 0)} دقیقه`;
}

function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const prefix = number > 0 ? '+' : '';
  return `${prefix}${number.toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function changeMark(value) {
  const number = numeric(value);
  if (number > 0) return '🟢 ▲';
  if (number < 0) return '🔴 ▼';
  return '⚪ •';
}

function getSymbolName(symbol) {
  return COLORS[symbol]?.fa || ({
    XAUT: 'تتر گلد', BRENT: 'نفت برنت', WTI: 'نفت WTI', XAUUSD: 'انس جهانی طلا',
    SILVER: 'نقره', SP500: 'شاخص S&P 500', NASDAQ: 'شاخص نزدک', DXY: 'شاخص دلار',
    DOW: 'شاخص داوجونز', RUSSELL2000: 'راسل ۲۰۰۰', VIX: 'شاخص نوسان VIX', NIKKEI: 'نیکی ۲۲۵', FTSE100: 'فوتسی ۱۰۰', DAX: 'شاخص دکس', HANGSENG: 'هنگ‌سنگ', NATGAS: 'گاز طبیعی', COPPER: 'مس', PLATINUM: 'پلاتین', PALLADIUM: 'پالادیوم', US10Y: 'بازده اوراق ۱۰ساله آمریکا',
    AAPL: 'اپل', MSFT: 'مایکروسافت', NVDA: 'انویدیا', TSLA: 'تسلا', AMZN: 'آمازون', GOOGL: 'آلفابت', META: 'متا', AVGO: 'برودکام', AMD: 'ای‌ام‌دی', ORCL: 'اوراکل', PLTR: 'پالانتیر', COIN: 'کوین‌بیس', SPCX: 'اسپیس‌ایکس',
    EURUSD: 'یورو/دلار', GBPUSD: 'پوند/دلار', USDJPY: 'دلار/ین', USDCHF: 'دلار/فرانک', USDCAD: 'دلار/دلار کانادا', AUDUSD: 'دلار استرالیا/دلار', NZDUSD: 'دلار نیوزیلند/دلار', USDTRY: 'دلار/لیر', EURGBP: 'یورو/پوند', EURJPY: 'یورو/ین', GBPJPY: 'پوند/ین', USDCNH: 'دلار/یوان فراساحلی', ...GLOBAL_CRYPTO_NAMES
  })[symbol] || symbol;
}

function currentStaleMinutes(env) {
  return clampInt(env.DATA_STALE_MINUTES, DEFAULT_STALE_MINUTES, 5, 180);
}

function isDataStale(data, env) {
  const timestamp = Date.parse(data?.timestamp || '');
  if (!Number.isFinite(timestamp)) return true;
  if (Date.now() - timestamp < -5 * 60 * 1000) return true;
  return Date.now() - timestamp > currentStaleMinutes(env) * 60 * 1000;
}

function ageText(timestamp) {
  const value = Date.parse(timestamp || '');
  if (!Number.isFinite(value)) return 'نامشخص';
  const age = Math.max(0, Math.floor((Date.now() - value) / 60000));
  if (age < 1) return 'کمتر از یک دقیقه';
  if (age < 60) return `${formatNumber(age, 0)} دقیقه`;
  const hours = Math.floor(age / 60);
  const minutes = age % 60;
  return `${formatNumber(hours, 0)} ساعت و ${formatNumber(minutes, 0)} دقیقه`;
}

function formatTime(timestamp) {
  const value = Date.parse(timestamp || '');
  if (!Number.isFinite(value)) return 'نامشخص';
  return new Date(value).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = HTTP_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('Request timeout'), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestData() {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const separator = DATA_URL.includes('?') ? '&' : '?';
      const response = await fetchWithTimeout(`${DATA_URL}${separator}t=${Date.now()}`, {
        headers: { 'Accept': 'application/json', 'Cache-Control': 'no-cache' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`Market data HTTP ${response.status}`);
      const data = await response.json();
      if (!data || typeof data !== 'object' || (!data.prices && !data.market)) throw new Error('Market data has an unexpected JSON shape');
      return data;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
  console.error('[market-data] fetch failed:', lastError?.message || 'unknown error');
  return null;
}

function logBotEvent(level, event, fields = {}) {
  const record = {
    timestamp: new Date().toISOString(),
    service: 'arzpulse-telegram-bot',
    event,
    ...fields
  };
  const line = `[ArzPulse] ${JSON.stringify(record)}`;
  const logger = typeof console[level] === 'function' ? console[level] : console.log;
  logger.call(console, line);
}

async function telegramApi(method, token, payload, timeoutMs = HTTP_TIMEOUT_MS) {
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');
  const startedAt = Date.now();
  const response = await fetchWithTimeout(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }, timeoutMs);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) {
    const description = result?.description || `Telegram API HTTP ${response.status}`;
    const error = new Error(description);
    error.telegramMethod = method;
    error.httpStatus = response.status;
    error.telegramErrorCode = result?.error_code || null;
    error.retryAfter = result?.parameters?.retry_after || null;
    logBotEvent('error', 'telegram_api_failed', {
      method,
      httpStatus: response.status,
      telegramErrorCode: error.telegramErrorCode,
      retryAfterSeconds: error.retryAfter,
      durationMs: Date.now() - startedAt,
      description: String(description).slice(0, 240)
    });
    throw error;
  }
  logBotEvent('debug', 'telegram_api_ok', { method, durationMs: Date.now() - startedAt });
  return result.result;
}

async function sendMessage(chatId, text, token, options = {}) {
  const safeText = String(text || '—');
  const chunks = splitPlainHtmlMessage(safeText, TELEGRAM_TEXT_LIMIT);
  let lastMessageId = false;
  for (const chunk of chunks) {
    try {
      const result = await telegramApi('sendMessage', token, {
        chat_id: chatId,
        text: chunk,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...options
      });
      lastMessageId = result?.message_id || false;
    } catch (error) {
      // One controlled fallback for invalid/unbalanced Telegram HTML. Other errors
      // (blocked bot, rate limit, timeout, missing chat) must not be disguised.
      if (/can't parse entities|parse entities|unsupported (?:start|end) tag|can't find end of the entity/i.test(error.message)) {
        try {
          const plain = htmlToPlainText(chunk);
          const result = await telegramApi('sendMessage', token, {
            chat_id: chatId,
            text: plain || 'پیام آماده شد اما قالب‌بندی آن قابل نمایش نبود.',
            disable_web_page_preview: true,
            ...options
          });
          lastMessageId = result?.message_id || false;
          console.warn('[sendMessage] HTML parse failed; plain-text fallback succeeded.');
          continue;
        } catch (fallbackError) {
          console.error('[sendMessage] plain-text fallback failed:', fallbackError.message);
          return false;
        }
      }
      console.error('[sendMessage] failed:', error.message);
      return false;
    }
  }
  return lastMessageId;
}

function htmlToPlainText(value) {
  return String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(?:p|blockquote|pre|div|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitPlainHtmlMessage(text, maxLength) {
  if (text.length <= maxLength) return [text];
  // Split by complete paragraphs first so Telegram markup tags usually remain balanced.
  const blocks = String(text).split(/\n{2,}/);
  const chunks = [];
  let current = '';
  for (const block of blocks) {
    if (!block) continue;
    if (block.length > maxLength) {
      if (current) { chunks.push(current); current = ''; }
      const pre = block.match(/^<pre><code>([\s\S]*)<\/code><\/pre>$/i);
      if (pre) {
        const lines = pre[1].split('\n');
        let part = '';
        for (const line of lines) {
          const next = part ? `${part}\n${line}` : line;
          if (next.length > maxLength - 32 && part) {
            chunks.push(`<pre><code>${part}</code></pre>`);
            part = line;
          } else part = next;
        }
        if (part) chunks.push(`<pre><code>${part}</code></pre>`);
      } else {
        // Last-resort split. sendMessage’s parse-error fallback will safely render plain text.
        for (let i = 0; i < block.length; i += maxLength - 16) chunks.push(block.slice(i, i + maxLength - 16));
      }
      continue;
    }
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= maxLength) current = candidate;
    else { chunks.push(current); current = block; }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text.slice(0, maxLength)];
}

async function editMessage(chatId, messageId, text, token) {
  if (!messageId) return false;
  const safeText = String(text || '—');
  try {
    await telegramApi('editMessageText', token, {
      chat_id: chatId, message_id: messageId, text: safeText,
      parse_mode: 'HTML', disable_web_page_preview: true
    });
    return true;
  } catch (error) {
    if (/message is not modified/i.test(error.message)) return true;
    if (/can't parse entities|parse entities|unsupported (?:start|end) tag|can't find end of the entity/i.test(error.message)) {
      try {
        await telegramApi('editMessageText', token, {
          chat_id: chatId, message_id: messageId, text: htmlToPlainText(safeText) || '—',
          disable_web_page_preview: true
        });
        console.warn('[editMessage] HTML parse failed; plain-text fallback succeeded.');
        return true;
      } catch (fallbackError) {
        if (/message is not modified/i.test(fallbackError.message)) return true;
        console.error('[editMessage] plain-text fallback failed:', fallbackError.message);
        return false;
      }
    }
    console.error('[editMessage] failed:', error.message);
    return false;
  }
}

async function getChannelSettings(env) {
  if (!env.SETTINGS_KV) return [];
  try {
    const result = await env.SETTINGS_KV.get(CHANNELS_KEY, { type: 'json' });
    if (result == null) return [];
    if (!Array.isArray(result)) throw new Error('The stored channels value is not a JSON array.');
    return [...new Set(result.map((id) => String(id)).filter((id) => /^-?\d+$/.test(id)))].slice(0, MAX_CHANNELS);
  } catch (error) {
    console.error('[kv] channels read failed:', error.message);
    // Never report a KV quota/network failure as an empty subscription list.
    throw new Error(`Cloudflare KV could not read channel settings: ${error.message}`);
  }
}

async function saveChannelSettings(env, channels) {
  if (!env.SETTINGS_KV) throw new Error('The SETTINGS_KV binding is missing in Cloudflare Worker settings');
  const normalized = [...new Set(channels.map((id) => String(id)).filter((id) => /^-?\d+$/.test(id)))].slice(0, MAX_CHANNELS);
  // One small KV value; market history is not stored in KV.
  await env.SETTINGS_KV.put(CHANNELS_KEY, JSON.stringify(normalized));
}

async function getChatSettingsMap(env) {
  if (!env.SETTINGS_KV) return {};
  const value = await env.SETTINGS_KV.get(CHAT_SETTINGS_KEY, { type: 'json' });
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function getChatSettings(env, chatId) {
  const map = await getChatSettingsMap(env);
  return normalizeDisplaySettings(map[String(chatId)] || {});
}

async function saveChatSettings(env, chatId, patch) {
  if (!env.SETTINGS_KV) throw new Error('SETTINGS_KV binding is missing');
  const map = await getChatSettingsMap(env);
  const old = map[String(chatId)] || {};
  map[String(chatId)] = { ...old, ...patch, updatedAt: new Date().toISOString() };
  const entries = Object.entries(map).slice(-500);
  await env.SETTINGS_KV.put(CHAT_SETTINGS_KEY, JSON.stringify(Object.fromEntries(entries)));
  return normalizeDisplaySettings(map[String(chatId)]);
}

async function sendChatMessage(chatId, message, token, env, settings = null, options = {}) {
  let prefs = settings;
  if (!prefs) {
    try { prefs = await getChatSettings(env, chatId); }
    catch (error) { console.warn('[chat-settings] read failed; using defaults:', error.message); prefs = {}; }
  }
  const normalized = normalizeDisplaySettings(prefs || {});
  return sendMessage(chatId, applyNumberFormat(message, normalized.numberFormat), token, options);
}

function formatSettingsMessage(settings, chatId) {
  const prefs = normalizeDisplaySettings(settings);
  const currencyLabels = { usd: 'USD / دلار', irr: 'IRR / ریال', irt: 'IRT / تومان', dual: 'ترکیبی / دلار + ریال' };
  const numberLabels = { fa: 'فارسی (۰۱۲۳)', en: 'English (0123)' };
  const digest = prefs.digest?.enabled ? `فعال · هر ${formatInterval(prefs.digest.intervalMinutes || 60)}` : 'غیرفعال';
  return [
    '⚙️ <b>ArzPulse · تنظیمات این چت</b>',
    `<blockquote>شناسهٔ چت: <code>${html(chatId)}</code>
اعداد: <b>${numberLabels[prefs.numberFormat]}</b>
واحد نمایش: <b>${currencyLabels[prefs.currency]}</b>
گزارش خودکار: <b>${digest}</b></blockquote>`,
    '<b>تغییر قالب عدد</b>', '<code>/numbers fa</code> · <code>/numbers en</code>',
    '<b>واحد قیمت</b>', '<code>/currency usd</code> · <code>/currency irr</code> · <code>/currency irt</code> · <code>/currency dual</code>',
    '<b>گزارش دوره‌ای</b>', '<code>/digest 30m</code> · <code>/digest 2h</code> · <code>/digest off</code> · <code>/digest status</code>',
    '<b>انتخاب بخش‌های گزارش</b>', '<code>/digestmarket all</code> یا ترکیبی از <code>local crypto stocks forex macro</code>',
    '<i>تغییرات برای همین چت ذخیره می‌شود و تنظیمات سایر کاربران را تغییر نمی‌دهد.</i>'
  ].join('\n');
}

async function getAlertPreferences(env) {
  if (!env.SETTINGS_KV) throw new Error('SETTINGS_KV binding is missing');
  try {
    const value = await env.SETTINGS_KV.get(ALERT_SUBSCRIBERS_KEY, { type: 'json' });
    if (!value) return {};
    if (Array.isArray(value)) return Object.fromEntries(value.map((id) => [String(id), { enabled: true, level: 'medium' }]));
    if (typeof value !== 'object') throw new Error('Alert preferences are not a JSON object');
    return value;
  } catch (error) {
    console.error('[alerts:kv] preferences read failed:', error.message);
    throw new Error(`Could not read alert preferences from KV: ${error.message}`);
  }
}

async function saveAlertPreferences(env, preferences) {
  if (!env.SETTINGS_KV) throw new Error('SETTINGS_KV binding is missing');
  const normalized = {};
  for (const [id, value] of Object.entries(preferences || {}).slice(0, MAX_ALERT_RECIPIENTS * 2)) {
    if (!/^-?\d+$/.test(String(id)) || !value || typeof value !== 'object') continue;
    const level = ['low', 'medium', 'high'].includes(value.level) ? value.level : 'medium';
    const markets = Array.isArray(value.markets) ? [...new Set(value.markets.filter((item) => ['local','crypto','stocks','forex','macro'].includes(item)))].slice(0, 5) : undefined;
    normalized[String(id)] = { enabled: value.enabled !== false, level, ...(markets ? { markets } : {}), updatedAt: value.updatedAt || new Date().toISOString() };
  }
  await env.SETTINGS_KV.put(ALERT_SUBSCRIBERS_KEY, JSON.stringify(normalized));
}

function alertScopeForEvent(event) {
  const kind = event?.metric?.kind;
  if (kind === 'stock') return 'stocks';
  if (kind === 'forex') return 'forex';
  if (kind === 'crypto') return 'crypto';
  if (kind === 'local') return 'local';
  return 'macro';
}

function alertLevelNumber(level) {
  return ({ low: 1, medium: 2, high: 3 })[String(level || 'medium').toLowerCase()] || 2;
}

async function getAlertRecipients(env) {
  if (!env.SETTINGS_KV || !env.TELEGRAM_BOT_TOKEN) return [];
  const [channels, preferences] = await Promise.all([getChannelSettings(env), getAlertPreferences(env)]);
  const recipients = new Map();
  for (const chatId of channels) {
    const preference = preferences[String(chatId)];
    if (preference?.enabled === false) continue;
    recipients.set(String(chatId), { chatId: String(chatId), level: preference?.level || 'medium', markets: Array.isArray(preference?.markets) ? preference.markets : ['local','crypto','stocks','forex','macro'], kind: 'channel' });
  }
  for (const [chatId, preference] of Object.entries(preferences)) {
    if (!/^-?\d+$/.test(chatId) || preference?.enabled !== true) continue;
    recipients.set(chatId, { chatId, level: preference.level || 'medium', markets: Array.isArray(preference.markets) ? preference.markets : ['local','crypto','stocks','forex','macro'], kind: 'subscriber' });
  }
  return [...recipients.values()].slice(0, MAX_ALERT_RECIPIENTS);
}

function makeAlertSnapshot(data) {
  const metrics = {};
  const attemptedAt = data?.timestamp || new Date().toISOString();
  const addPrice = (id, symbol, item, kind, currency, name) => {
    if (!item || item.stale) return;
    const price = numeric(item.lastPrice ?? item.latest ?? item.last ?? item.price ?? item.close);
    if (!positive(price)) return;
    metrics[id] = {
      id, symbol, name: name || symbol, kind, currency, price,
      change24: Number.isFinite(Number(item.change)) ? Number(item.change) : null,
      high: numeric(item.high ?? item.dayHigh ?? item.highPrice),
      low: numeric(item.low ?? item.dayLow ?? item.lowPrice),
      volume: numeric(item.volume ?? item.volumeUsd ?? item.quoteVolume),
      volumeUsd: numeric(item.volumeUsd ?? item.quoteVolume),
      trades: numeric(item.trades ?? item.count),
      source: String(item.source || (kind === 'crypto' ? 'Global crypto' : kind === 'local' ? 'Local market' : 'Market data')),
      timestamp: item.fetchedAt || item.timestamp || attemptedAt
    };
  };
  for (const [symbol, item] of Object.entries(data?.prices || {})) {
    const cat = ['USDT', 'XAUT', 'BTC', 'ETH', 'NOT'].includes(symbol) ? (['BTC', 'ETH', 'NOT'].includes(symbol) ? 'crypto' : 'local') : 'local';
    addPrice(`local:${symbol}`, symbol, item, cat, 'IRR', `${getSymbolName(symbol)} · بازار داخلی`);
  }
  for (const [symbol, item] of Object.entries(data?.market || {})) {
    addPrice(`market:${symbol}`, symbol, item, ['BRENT', 'WTI', 'XAUUSD', 'SILVER'].includes(symbol) ? 'commodity' : 'index', 'USD', getSymbolName(symbol));
  }
  for (const [symbol, item] of Object.entries(data?.globalCrypto || {})) {
    addPrice(`global:${symbol}`, symbol, item, 'crypto', 'USD', `${GLOBAL_CRYPTO_NAMES[symbol] || symbol} · بازار جهانی`);
  }
  for (const [symbol, item] of Object.entries(data?.equities || {})) {
    addPrice(`stock:${symbol}`, symbol, item, 'stock', 'USD', `${getSymbolName(symbol)} · سهام آمریکا`);
  }
  for (const [symbol, item] of Object.entries(data?.forex || {})) {
    addPrice(`forex:${symbol}`, symbol, item, 'forex', 'quote', `${getSymbolName(symbol)} · فارکس`);
  }

  const context = data?.marketContext || {};
  const indicators = {};
  const global = context.global;
  if (global && !global.stale && positive(global.totalMarketCapUsd)) {
    indicators.marketCap = { value: numeric(global.totalMarketCapUsd), change24: numeric(global.marketCapChange24h), timestamp: global.timestamp || global.fetchedAt || attemptedAt, source: global.source || 'Global crypto stats' };
  }
  const fg = context.fearGreed;
  if (fg && !fg.stale && Number.isFinite(Number(fg.value))) {
    indicators.fearGreed = { value: numeric(fg.value), classification: String(fg.classification || 'Unknown'), timestamp: fg.timestamp || fg.fetchedAt || attemptedAt, source: fg.source || 'Alternative.me' };
  }
  const derivatives = context.derivatives || {};
  for (const symbol of ['BTC', 'ETH']) {
    const item = derivatives[symbol];
    if (!item || item.stale) continue;
    if (Number.isFinite(Number(item.fundingRate))) indicators[`${symbol.toLowerCase()}Funding`] = { value: numeric(item.fundingRate), timestamp: item.timestamp || item.fetchedAt || attemptedAt, source: item.source || 'Binance USD-M Futures' };
    if (symbol === 'BTC' && positive(item.openInterestUsd)) indicators.btcOpenInterest = { value: numeric(item.openInterestUsd), timestamp: item.openInterestTimestamp || item.timestamp || attemptedAt, source: item.source || 'Binance USD-M Futures' };
  }
  const crypto = Object.values(data?.globalCrypto || {}).filter((item) => item && !item.stale && Number.isFinite(Number(item.change)) && positive(item.last));
  const up = crypto.filter((item) => Number(item.change) >= 2).length;
  const down = crypto.filter((item) => Number(item.change) <= -2).length;
  const total = crypto.length;
  const breadth = { total, up, down, upShare: total ? up / total : 0, downShare: total ? down / total : 0, timestamp: attemptedAt };
  return { timestamp: attemptedAt, metrics, indicators, breadth };
}

function getAlertMoveThreshold(metric, env) {
  if (metric.kind === 'crypto') return numeric(env.ALERT_CRYPTO_MOVE_PCT) || 0.85;
  if (metric.kind === 'local') return numeric(env.ALERT_LOCAL_MOVE_PCT) || 0.45;
  if (metric.kind === 'stock') return numeric(env.ALERT_STOCK_MOVE_PCT) || 0.8;
  if (metric.kind === 'forex') return numeric(env.ALERT_FOREX_MOVE_PCT) || 0.18;
  return numeric(env.ALERT_MACRO_MOVE_PCT) || 0.55;
}

function getAlertDailyThreshold(metric) {
  if (metric.kind === 'crypto') return 3;
  if (metric.kind === 'local') return 1.5;
  if (metric.kind === 'stock') return 2.5;
  if (metric.kind === 'forex') return 0.75;
  return 1.25;
}

function alertImpactText(metric, direction, type) {
  if (type === 'funding') return metric.symbol === 'BTC' || metric.symbol === 'ETH'
    ? 'Funding بسیار مثبت معمولاً به معنی هزینهٔ بیشتر نگهداری موقعیت لانگ است؛ Funding منفی می‌تواند برعکس باشد. این شاخص به‌تنهایی جهت بازار را پیش‌بینی نمی‌کند.'
    : 'Funding یک شاخص موقعیت‌گیری بازار مشتقه است و به‌تنهایی جهت بعدی قیمت را تعیین نمی‌کند.';
  if (type === 'open-interest') return 'افزایش Open Interest یعنی ارزش/حجم قراردادهای باز بیشتر شده؛ بدون ترکیب با قیمت و حجم، مشخص نمی‌کند کدام سمت معامله‌گران غالب است.';
  if (type === 'sentiment') return 'تغییر سریع احساسات می‌تواند با افزایش نوسان و تغییر رفتار معامله‌گران همراه شود؛ شاخص ترس‌وطمع سیگنال قطعی خریدوفروش نیست.';
  if (type === 'breadth') return 'هم‌جهت شدن تعداد زیادی از رمزارزها می‌تواند نشانهٔ حرکت فراگیر بازار باشد و ریسک هم‌بستگی سبد را افزایش دهد.';
  if (type === 'market-cap') return 'تغییر قابل‌توجه ارزش کل بازار به‌معنای حرکت در سطح کلان است؛ ترکیب آن با حجم، دامیننس و نقدشوندگی مهم است.';
  if (metric.kind === 'local') return 'این حرکت می‌تواند قیمت‌گذاری ریالی و معادل دلاری دارایی را جابه‌جا کند. نرخ تبدیل بر پایهٔ USDT/IRR پروژه تخمینی است و لزوماً نرخ اسکناس آزاد نیست.';
  if (metric.kind === 'stock') return 'این تغییر مربوط به سهام شرکت است؛ حجم معامله، وضعیت جلسهٔ معاملاتی، رویدادهای شرکتی و پوشش فید (IEX یا SIP) را کنار قیمت بررسی کن.';
  if (metric.kind === 'forex') return 'حرکت جفت‌ارز می‌تواند از نرخ بهره، داده‌های اقتصادی و نقدشوندگی جلسه‌های لندن/نیویورک اثر بگیرد؛ timestamp و منبع نرخ را بررسی کن.';
  if (metric.kind === 'commodity' || metric.kind === 'index') return 'این حرکت می‌تواند بر دارایی‌های مرتبط و جوّ ریسک بازار اثر بگذارد؛ ساعت معاملاتی، تأخیر منبع و سایر عوامل کلان را هم بررسی کن.';
  return direction === 'down'
    ? 'افت سریع می‌تواند با افزایش نوسان، لیکوییدیشن یا تغییر جریان نقدینگی همراه شود؛ برای نتیجه‌گیری، حجم، دامیننس و بازار مشتقه را هم بررسی کن.'
    : 'جهش سریع می‌تواند با افزایش نوسان و ریسک دنبال‌کردن حرکت همراه شود؛ حجم، نقدشوندگی و داده‌های مشتقه را کنار قیمت بسنج.';
}

function buildAlertEvents(previous, current, env = {}) {
  const events = [];
  const priorMetrics = previous?.metrics || {};
  for (const [id, metric] of Object.entries(current.metrics || {})) {
    const before = priorMetrics[id];
    if (!before || !positive(before.price) || !positive(metric.price)) continue;
    const move = ((metric.price - before.price) / before.price) * 100;
    const absMove = Math.abs(move);
    const threshold = getAlertMoveThreshold(metric, env);
    if (absMove >= threshold) {
      const severity = absMove >= Math.max(threshold * 3.2, metric.kind === 'crypto' ? 2.8 : metric.kind === 'forex' ? 0.65 : 1.8) ? 3 : absMove >= threshold * 1.8 ? 2 : 1;
      events.push({
        id: `shock:${id}`, cooldownKey: `move:${id}`, type: 'shock', severity,
        title: `${metric.name} (${metric.symbol}) · ${move >= 0 ? 'جهش صعودی' : 'افت سریع'}`,
        symbol: metric.symbol, metric, move, beforePrice: before.price,
        direction: move >= 0 ? 'up' : 'down', previousTimestamp: previous.timestamp,
        impact: alertImpactText(metric, move >= 0 ? 'up' : 'down', 'price-move')
      });
      continue;
    }
    const dailyThreshold = getAlertDailyThreshold(metric);
    const priorDaily = Number(before.change24);
    const nowDaily = Number(metric.change24);
    const priorValid = before.change24 != null && Number.isFinite(priorDaily), nowValid = metric.change24 != null && Number.isFinite(nowDaily);
    if (priorValid && nowValid && Math.abs(nowDaily) >= dailyThreshold && Math.abs(priorDaily) < dailyThreshold) {
      const severity = Math.abs(nowDaily) >= dailyThreshold * 2 ? 3 : 2;
      events.push({
        id: `daily:${id}:${nowDaily >= 0 ? 'up' : 'down'}`, cooldownKey: `daily:${id}`, type: 'daily-threshold', severity,
        title: `${metric.name} (${metric.symbol}) · عبور از آستانهٔ تغییر روزانه`,
        symbol: metric.symbol, metric, move: null, dailyChange: nowDaily,
        direction: nowDaily >= 0 ? 'up' : 'down', previousTimestamp: previous.timestamp,
        impact: alertImpactText(metric, nowDaily >= 0 ? 'up' : 'down', 'daily-threshold')
      });
    }
  }

  const oldIndicators = previous?.indicators || {};
  const indicators = current.indicators || {};
  const oldFg = oldIndicators.fearGreed, fg = indicators.fearGreed;
  if (oldFg && fg && Math.abs(Number(fg.value) - Number(oldFg.value)) >= 15) {
    const delta = Number(fg.value) - Number(oldFg.value);
    events.push({ id: 'sentiment:shift', cooldownKey: 'sentiment:shift', type: 'sentiment', severity: Math.abs(delta) >= 25 ? 3 : 2,
      title: 'تغییر شدید شاخص ترس و طمع', symbol: 'F&G', move: delta, metric: { name: 'Fear & Greed', symbol: 'F&G', kind: 'indicator', price: fg.value, source: fg.source, currency: 'points' },
      details: `مقدار شاخص از ${formatNumber(oldFg.value, 0)} به ${formatNumber(fg.value, 0)} رسیده است (${delta > 0 ? '+' : ''}${formatNumber(delta, 0)} واحد).`, impact: alertImpactText({ symbol: 'F&G' }, '', 'sentiment') });
  }
  const oldCap = oldIndicators.marketCap, cap = indicators.marketCap;
  if (oldCap && cap && Math.abs(Number(cap.change24)) >= 3 && Math.abs(Number(oldCap.change24)) < 3) {
    const delta = Number(cap.change24);
    events.push({ id: 'market-cap:threshold', cooldownKey: 'market-cap:threshold', type: 'market-cap', severity: Math.abs(delta) >= 5 ? 3 : 2,
      title: 'عبور تغییر ارزش کل بازار از ۳٪', symbol: 'TOTAL', metric: { name: 'ارزش کل بازار کریپتو', symbol: 'TOTAL', kind: 'indicator', price: cap.value, change24: delta, source: cap.source, currency: 'USD' }, dailyChange: delta,
      direction: delta >= 0 ? 'up' : 'down', impact: alertImpactText({}, '', 'market-cap') });
  }
  for (const symbol of ['BTC', 'ETH']) {
    const key = `${symbol.toLowerCase()}Funding`;
    const before = oldIndicators[key], item = indicators[key];
    if (before && item && Math.abs(Number(item.value)) >= 0.0005 && Math.abs(Number(before.value)) < 0.0005) {
      const rate = Number(item.value);
      events.push({ id: `funding:${symbol}`, cooldownKey: `funding:${symbol}`, type: 'funding', severity: Math.abs(rate) >= 0.001 ? 3 : 2,
        title: `${symbol} · نرخ Funding غیرعادی`, symbol, metric: { name: `${symbol} Funding`, symbol, kind: 'indicator', price: rate, source: item.source, currency: 'funding' },
        details: `نرخ Funding به ${(rate * 100).toFixed(4)}٪ رسیده است.`, impact: alertImpactText({ symbol }, '', 'funding') });
    }
  }
  const oldOi = oldIndicators.btcOpenInterest, oi = indicators.btcOpenInterest;
  if (oldOi && oi && positive(oldOi.value)) {
    const move = (Number(oi.value) - Number(oldOi.value)) / Number(oldOi.value) * 100;
    if (Math.abs(move) >= 8) events.push({ id: 'open-interest:btc', cooldownKey: 'open-interest:btc', type: 'open-interest', severity: Math.abs(move) >= 12 ? 3 : 2,
      title: `BTC · تغییر سریع Open Interest`, symbol: 'BTC', move, metric: { name: 'BTC Open Interest', symbol: 'BTC', kind: 'indicator', price: oi.value, source: oi.source, currency: 'USD' },
      impact: alertImpactText({ symbol: 'BTC' }, '', 'open-interest') });
  }
  const breadth = current.breadth, priorBreadth = previous?.breadth;
  if (breadth && breadth.total >= 12) {
    const side = breadth.upShare >= 0.75 ? 'up' : breadth.downShare >= 0.75 ? 'down' : null;
    const oldSide = priorBreadth?.upShare >= 0.75 ? 'up' : priorBreadth?.downShare >= 0.75 ? 'down' : null;
    if (side && side !== oldSide) {
      const count = side === 'up' ? breadth.up : breadth.down;
      events.push({ id: 'market-breadth:extreme', cooldownKey: 'market-breadth:extreme', type: 'breadth', severity: 2,
        title: side === 'up' ? 'عرض بازار: صعود فراگیر رمزارزها' : 'عرض بازار: افت فراگیر رمزارزها', symbol: 'BREADTH', direction: side,
        details: `${count} از ${breadth.total} رمزارز معتبر تغییر روزانهٔ ${side === 'up' ? 'حداقل +۲٪' : 'حداکثر −۲٪'} داشته‌اند.`, impact: alertImpactText({}, side, 'breadth') });
    }
  }
  return events.sort((a, b) => b.severity - a.severity || Math.abs(Number(b.move || b.dailyChange || 0)) - Math.abs(Number(a.move || a.dailyChange || 0)));
}

function buildWindowMoveEvents(current, history, env = {}) {
  const windows = [
    { key: '15m', label: '۱۵ دقیقه', ms: 15 * 60 * 1000, tolerance: 8 * 60 * 1000, cooldownMinutes: 25, thresholds: { crypto: 1.75, local: 0.9, commodity: 0.8, index: 0.8, stock: 0.8, forex: 0.18 } },
    { key: '1h', label: '۱ ساعت', ms: 60 * 60 * 1000, tolerance: 20 * 60 * 1000, cooldownMinutes: 60, thresholds: { crypto: 3.1, local: 1.7, commodity: 1.4, index: 1.4, stock: 1.5, forex: 0.35 } },
    { key: '6h', label: '۶ ساعت', ms: 6 * 60 * 60 * 1000, tolerance: 45 * 60 * 1000, cooldownMinutes: 120, thresholds: { crypto: 5.5, local: 3.2, commodity: 2.5, index: 2.5, stock: 2.8, forex: 0.75 } }
  ];
  const now = Date.parse(current?.timestamp || '');
  if (!Number.isFinite(now)) return [];
  const events = [];
  for (const window of windows) {
    const targetAge = window.ms;
    const candidate = (history || []).map((snapshot) => ({ snapshot, age: now - Date.parse(snapshot?.timestamp || '') }))
      .filter((row) => Number.isFinite(row.age) && row.age > 0 && Math.abs(row.age - targetAge) <= window.tolerance)
      .sort((a, b) => Math.abs(a.age - targetAge) - Math.abs(b.age - targetAge))[0]?.snapshot;
    if (!candidate) continue;
    for (const [id, metric] of Object.entries(current.metrics || {})) {
      const before = candidate.metrics?.[id];
      if (!before || !positive(before.price) || !positive(metric.price)) continue;
      const move = (Number(metric.price) - Number(before.price)) / Number(before.price) * 100;
      const threshold = window.thresholds[metric.kind] ?? window.thresholds.index;
      if (Math.abs(move) < threshold) continue;
      const severity = Math.abs(move) >= threshold * 2 ? 3 : Math.abs(move) >= threshold * 1.35 ? 2 : 1;
      events.push({
        id: `window:${id}:${window.key}`, cooldownKey: `window:${id}:${window.key}`, type: 'window-move', severity,
        title: `${metric.name} (${metric.symbol}) · حرکت ${move >= 0 ? 'صعودی' : 'نزولی'} ${window.label} اخیر`,
        symbol: metric.symbol, metric, move, beforePrice: before.price, direction: move >= 0 ? 'up' : 'down',
        periodLabel: window.label, periodKey: window.key, cooldownMinutes: window.cooldownMinutes,
        impact: alertImpactText(metric, move >= 0 ? 'up' : 'down', 'price-move')
      });
    }
  }
  return events;
}

function combinePriceMoveEvents(events) {
  const combined = [];
  const byAssetAndDirection = new Map();
  for (const event of events) {
    const isPriceMove = ['shock', 'window-move'].includes(event.type) && event.metric?.id && ['up', 'down'].includes(event.direction);
    if (!isPriceMove) { combined.push({ ...event, cooldownKeys: [event.cooldownKey].filter(Boolean) }); continue; }
    const key = `${event.metric.id}:${event.direction}`;
    const existing = byAssetAndDirection.get(key);
    const moveInfo = event.type === 'window-move'
      ? { periodLabel: event.periodLabel, move: event.move, beforePrice: event.beforePrice, cooldownKey: event.cooldownKey }
      : null;
    if (!existing) {
      const first = { ...event, cooldownKeys: [event.cooldownKey].filter(Boolean), windowMoves: moveInfo ? [moveInfo] : [] };
      byAssetAndDirection.set(key, first);
      combined.push(first);
      continue;
    }
    // Keep a sudden-move event as the primary explanation; attach timeframe
    // moves to it so one asset does not generate a burst of nearly identical alerts.
    if (event.type === 'shock' && existing.type !== 'shock') {
      const at = combined.indexOf(existing);
      const promoted = { ...event, severity: Math.max(existing.severity, event.severity), cooldownKeys: [...existing.cooldownKeys], windowMoves: [...existing.windowMoves] };
      if (event.cooldownKey && !promoted.cooldownKeys.includes(event.cooldownKey)) promoted.cooldownKeys.push(event.cooldownKey);
      if (at >= 0) combined[at] = promoted;
      byAssetAndDirection.set(key, promoted);
      continue;
    }
    if (event.cooldownKey && !existing.cooldownKeys.includes(event.cooldownKey)) existing.cooldownKeys.push(event.cooldownKey);
    if (moveInfo && !existing.windowMoves.some((row) => row.periodLabel === moveInfo.periodLabel)) existing.windowMoves.push(moveInfo);
    existing.severity = Math.max(existing.severity, event.severity);
    if (event.impact && !existing.impact) existing.impact = event.impact;
  }
  return combined;
}

function buildAlertMessage(event, data, settings = {}) {
  const prefs = normalizeDisplaySettings(settings);
  const level = event.severity >= 3 ? '🚨 بحرانی' : event.severity === 2 ? '⚠️ مهم' : '🔎 رصد';
  const sign = event.direction === 'up' ? '🟢' : event.direction === 'down' ? '🔴' : '🟠';
  const lines = [`${level} <b>ArzPulse · هشدار خودکار بازار</b>`, `${sign} <b>${html(event.title)}</b>`];
  if (event.details) lines.push(`<blockquote>${html(event.details)}</blockquote>`);
  const metric = event.metric;
  const rows = [];
  if (metric?.price != null && positive(metric.price)) {
    let shownPrice;
    if (metric.currency === 'IRR') shownPrice = formatLocalAmount(metric.price, data, prefs);
    else if (metric.currency === 'USD') shownPrice = formatSecurityAmount(metric.price, data, prefs);
    else if (metric.currency === 'funding') shownPrice = `${(Number(metric.price) * 100).toFixed(4)}٪`;
    else if (metric.currency === 'points') shownPrice = `${formatNumber(metric.price, 0)} از ۱۰۰`;
    else shownPrice = formatNumber(metric.price, 2);
    rows.push(`قیمت/مقدار فعلی   ${shownPrice}`);
  }
  if (event.move != null && event.type === 'shock') rows.push(`تغییر از Snapshot قبلی   ${event.move > 0 ? '+' : ''}${formatNumber(event.move, 2)}٪`);
  if (event.type === 'window-move' && !event.windowMoves?.length && event.move != null) rows.push(`تغییر بازهٔ ${event.periodLabel}   ${event.move > 0 ? '+' : ''}${formatNumber(event.move, 2)}٪`);
  for (const move of event.windowMoves || []) rows.push(`تغییر ${move.periodLabel} اخیر   ${move.move > 0 ? '+' : ''}${formatNumber(move.move, 2)}٪`);
  if (event.move != null && event.type === 'open-interest') rows.push(`تغییر Open Interest   ${event.move > 0 ? '+' : ''}${formatNumber(event.move, 2)}٪`);
  if (event.dailyChange != null) rows.push(`تغییر ۲۴ساعته   ${event.dailyChange > 0 ? '+' : ''}${formatNumber(event.dailyChange, 2)}٪`);
  if (metric?.high && metric?.low && metric.high > metric.low) rows.push(`بازهٔ روز   ${formatNumber(metric.low, 4)} — ${formatNumber(metric.high, 4)}`);
  if (metric?.volumeUsd > 0) rows.push(`حجم ۲۴ساعت   ${formatCompactUsd(metric.volumeUsd, prefs.numberFormat)}`);
  else if (metric?.volume > 0) rows.push(`حجم   ${formatNumber(metric.volume, 2)}`);
  if (metric?.trades > 0) rows.push(`تعداد معاملات   ${formatNumber(metric.trades, 0)}`);
  if (metric?.source) rows.push(`منبع   ${html(metric.source)}`);
  if (metric?.timestamp || data?.timestamp) rows.push(`Snapshot   ${html(formatTime(metric.timestamp || data.timestamp))}`);
  if (rows.length) lines.push(`<pre><code>${rows.join('\n')}</code></pre>`);
  if (event.impact) lines.push(`<blockquote><b>برداشت بازار</b>
${html(event.impact)}</blockquote>`);
  const context = data?.marketContext || {};
  const global = context.global;
  if (global && (global.btcDominance != null || global.ethDominance != null)) {
    lines.push(`<blockquote>کانتکست: دامیننس BTC ${global.btcDominance != null ? `${formatNumber(global.btcDominance, 2)}٪` : '—'} · ETH ${global.ethDominance != null ? `${formatNumber(global.ethDominance, 2)}٪` : '—'} · ارزش کل بازار ${positive(global.totalMarketCapUsd) ? formatCompactUsd(global.totalMarketCapUsd) : '—'}</blockquote>`);
  }
  lines.push('<i>هشدار از داده‌های Snapshot ساخته شده است و توصیهٔ خرید یا فروش نیست. تأخیر منبع و نقدشوندگی را بررسی کن.</i>');
  return lines.join('\n\n');
}

async function processAutomaticAlerts(env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.SETTINGS_KV) {
    console.warn('[alerts] TELEGRAM_BOT_TOKEN or SETTINGS_KV is missing; automatic alerts skipped.');
    return { sent: 0, reason: 'configuration-missing' };
  }
  const data = await fetchLatestData();
  if (!data || isDataStale(data, { ...env, DATA_STALE_MINUTES: String(Math.min(20, currentStaleMinutes(env))) })) {
    console.warn('[alerts] fresh market snapshot unavailable; retaining previous baseline.');
    return { sent: 0, reason: 'snapshot-unavailable-or-stale' };
  }
  const current = makeAlertSnapshot(data);
  let previous = null;
  let cooldowns = {};
  let alertHistory = [];
  try {
    const [state, storedCooldowns] = await Promise.all([
      env.SETTINGS_KV.get(ALERT_STATE_KEY, { type: 'json' }),
      env.SETTINGS_KV.get(ALERT_COOLDOWNS_KEY, { type: 'json' })
    ]);
    cooldowns = storedCooldowns && typeof storedCooldowns === 'object' ? storedCooldowns : {};
    if (state && state.version === 2 && state.snapshot) {
      previous = state.snapshot;
      alertHistory = Array.isArray(state.history) ? state.history : [];
    } else {
      // Migrate the split v1 keys only if the consolidated v2 state is not present.
      // This keeps existing deployments' baselines and rolling history intact.
      [previous, alertHistory] = await Promise.all([
        env.SETTINGS_KV.get(ALERT_SNAPSHOT_KEY, { type: 'json' }),
        env.SETTINGS_KV.get(ALERT_HISTORY_KEY, { type: 'json' })
      ]);
      if (!Array.isArray(alertHistory)) alertHistory = [];
    }
  } catch (error) {
    console.error('[alerts:kv] baseline read failed:', error.message);
    throw new Error(`Automatic alerts paused because KV read failed: ${error.message}`);
  }
  const snapshotGap = previous?.timestamp ? Date.parse(current.timestamp) - Date.parse(previous.timestamp) : 0;
  const gapTooLong = !Number.isFinite(snapshotGap) || snapshotGap <= 0 || snapshotGap > ALERT_SNAPSHOT_MAX_AGE_MS;
  const hasNewSnapshot = !previous?.timestamp || Date.parse(current.timestamp) > Date.parse(previous.timestamp);
  if (!hasNewSnapshot) return { sent: 0, reason: 'snapshot-unchanged' };
  if (!previous || gapTooLong) {
    await env.SETTINGS_KV.put(ALERT_STATE_KEY, JSON.stringify({ version: 2, snapshot: current, history: [current] }));
    console.log(`[alerts] baseline ${previous ? 'reset after long gap' : 'seeded'} at ${current.timestamp}; no initial alerts sent.`);
    return { sent: 0, reason: previous ? 'baseline-reset' : 'baseline-seeded' };
  }

  const historyCutoff = Date.parse(current.timestamp) - (6 * 60 * 60 * 1000 + 50 * 60 * 1000);
  const retainedHistory = alertHistory.filter((snapshot) => {
    const stamp = Date.parse(snapshot?.timestamp || '');
    return Number.isFinite(stamp) && stamp >= historyCutoff && stamp < Date.parse(current.timestamp);
  });
  const nextHistory = [...retainedHistory, current].slice(-80);
  const events = [...buildAlertEvents(previous, current, env), ...buildWindowMoveEvents(current, retainedHistory, env)]
    .sort((a, b) => b.severity - a.severity || Math.abs(Number(b.move || b.dailyChange || 0)) - Math.abs(Number(a.move || a.dailyChange || 0)))
    .slice(0, ALERT_MAX_EVENTS_PER_RUN * 8);
  const persistBaseline = async () => env.SETTINGS_KV.put(
    ALERT_STATE_KEY,
    JSON.stringify({ version: 2, snapshot: current, history: nextHistory })
  );
  if (!events.length) {
    await persistBaseline();
    return { sent: 0, reason: 'no-threshold-crossings' };
  }
  const now = Date.now();
  const cooldownMs = Math.max(15, Math.min(240, Number.parseInt(env.ALERT_COOLDOWN_MINUTES || '25', 10) || 25)) * 60 * 1000;
  const readyRaw = events.filter((event) => now - Number(cooldowns[event.cooldownKey] || 0) >= Math.max(cooldownMs, Number(event.cooldownMinutes || 0) * 60 * 1000));
  if (!readyRaw.length) {
    await persistBaseline();
    return { sent: 0, reason: 'cooldown' };
  }
  const ready = combinePriceMoveEvents(readyRaw)
    .sort((a, b) => b.severity - a.severity || Math.abs(Number(b.move || b.dailyChange || 0)) - Math.abs(Number(a.move || a.dailyChange || 0)))
    .slice(0, ALERT_MAX_EVENTS_PER_RUN);
  const recipients = await getAlertRecipients(env);
  if (!recipients.length) {
    // Keep the baseline current when no destinations exist; enabling alerts later
    // must not deliver a backlog of historical moves.
    await persistBaseline();
    console.log('[alerts] thresholds crossed but no alert destinations are enabled. Use /alertson in a private chat or keep a /setchannel destination enabled.');
    return { sent: 0, reason: 'no-recipients' };
  }
  const eligibleEvents = ready.filter((event) => recipients.some((recipient) => event.severity >= alertLevelNumber(recipient.level) && (recipient.markets || ['local','crypto','stocks','forex','macro']).includes(alertScopeForEvent(event))));
  if (!eligibleEvents.length) {
    await persistBaseline();
    return { sent: 0, reason: 'filtered-by-recipient-level' };
  }

  let sendCount = 0;
  const newCooldowns = { ...cooldowns };
  let chatSettings = {};
  try { chatSettings = await getChatSettingsMap(env); }
  catch (error) { console.warn('[alerts] chat display preferences unavailable; using defaults:', error.message); }
  for (const event of eligibleEvents) {
    let delivered = 0;
    for (const recipient of recipients) {
      if (event.severity < alertLevelNumber(recipient.level) || !(recipient.markets || ['local','crypto','stocks','forex','macro']).includes(alertScopeForEvent(event))) continue;
      const prefs = normalizeDisplaySettings(chatSettings[String(recipient.chatId)] || {});
      const message = applyNumberFormat(buildAlertMessage(event, data, prefs), prefs.numberFormat);
      try {
        const result = await sendMessage(recipient.chatId, message, env.TELEGRAM_BOT_TOKEN);
        if (result) { delivered += 1; sendCount += 1; }
      } catch (error) {
        console.error(`[alerts] send failed for ${recipient.chatId} (${event.id}):`, error.message);
      }
    }
    if (delivered > 0) for (const key of (event.cooldownKeys || [event.cooldownKey]).filter(Boolean)) newCooldowns[key] = now;
  }
  // Retain only active cooldown entries; avoid unbounded KV growth.
  for (const [key, value] of Object.entries(newCooldowns)) if (now - Number(value || 0) > 7 * 86400000) delete newCooldowns[key];
  const cooldownsJson = JSON.stringify(newCooldowns);
  if (cooldownsJson !== JSON.stringify(cooldowns)) await env.SETTINGS_KV.put(ALERT_COOLDOWNS_KEY, cooldownsJson);
  // If every send failed, leave the previous baseline in place so the same alert
  // can be retried on the next scheduled run instead of silently disappearing.
  if (sendCount > 0) await persistBaseline();
  console.log(`[alerts] ${sendCount} alert message(s) sent from ${eligibleEvents.length} eligible event(s) to ${recipients.length} destination(s).`);
  return { sent: sendCount, events: eligibleEvents.length };
}

function alertsHelpMessage(preference, isChannel) {
  const enabled = preference?.enabled === true || (isChannel && preference?.enabled !== false);
  const level = ['low', 'medium', 'high'].includes(preference?.level) ? preference.level : 'medium';
  const levelFa = ({ low: 'همه هشدارها', medium: 'مهم و بحرانی', high: 'فقط بحرانی' })[level];
  const markets = Array.isArray(preference?.markets) ? preference.markets : ['local','crypto','stocks','forex','macro'];
  const marketLabels = { local:'داخلی', crypto:'کریپتو', stocks:'سهام', forex:'فارکس', macro:'ماکرو' };
  return [
    '🛰 <b>ArzPulse · تنظیم هشدارهای خودکار</b>',
    `<blockquote>وضعیت این چت: <b>${enabled ? 'فعال' : 'غیرفعال'}</b> · حساسیت: <b>${levelFa}</b> · دامنه: <b>${markets.map((value) => marketLabels[value] || value).join('، ')}</b></blockquote>`,
    '<b>چه چیزی هشدار می‌دهد؟</b>',
    '• جهش/افت غیرمعمول بین Snapshotها با زمان، قیمت، تغییر، حجم، منبع و توضیح ریسک',
    '• عبور تغییر ۲۴ساعته از آستانهٔ مهم',
    '• تغییر شدید Fear & Greed یا ارزش کل بازار',
    '• سهام آمریکا (از جمله AAPL، NVDA، TSLA و SPCX)، جفت‌ارزهای فارکس و شاخص‌ها/کالاها',
    '• Funding غیرعادی، تغییر سریع Open Interest و حرکت فراگیر رمزارزها',
    '',
    `<pre><code>/alertson          فعال‌سازی برای این چت
/alertsoff         غیرفعال‌سازی هشدار این چت
/alertlevel low    همه هشدارها
/alertlevel medium مهم و بحرانی
/alertlevel high   فقط بحرانی
/alertscope all    همهٔ بازارها
/alertscope stocks سهام آمریکا
/alertscope forex  جفت‌ارزهای فارکس
/alertscope crypto رمزارزها
/alertscope macro  شاخص‌ها و کالاها
/alerts            وضعیت و راهنما</code></pre>`,
    '<blockquote>هشدارها با مقایسهٔ Snapshotهای متوالی، آستانه‌های قابل تنظیم و وقفهٔ ضدتکرار ساخته می‌شوند. دادهٔ کهنه باعث تولید هشدار قیمت نمی‌شود. هشدار بازار توصیهٔ سرمایه‌گذاری نیست.</blockquote>'
  ].join('\n');
}

function parseCommand(text) {
  const match = String(text || '').trim().match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return { name: match[1].toLowerCase(), args: (match[2] || '').trim() };
}

function adminIdSet(env) {
  return new Set(String(env.BOT_ADMIN_IDS || '').split(',').map((part) => part.trim()).filter(Boolean));
}

function isConfiguredAdmin(user, env) {
  if (!user?.id) return false;
  const ids = adminIdSet(env);
  return ids.size > 0 && ids.has(String(user.id));
}

async function isChatAdmin(message, env) {
  if (isConfiguredAdmin(message.from, env)) return true;
  // channel_post updates do not always contain the posting user's ID. Only a post
  // that came from the same channel itself is accepted when no explicit ID allowlist exists.
  if (message.sender_chat?.id != null && String(message.sender_chat.id) === String(message.chat?.id)) return true;
  if (!message.from?.id || !message.chat?.id || !env.TELEGRAM_BOT_TOKEN) return false;
  try {
    const member = await telegramApi('getChatMember', env.TELEGRAM_BOT_TOKEN, {
      chat_id: message.chat.id,
      user_id: message.from.id
    });
    return ['creator', 'administrator'].includes(member?.status);
  } catch (error) {
    console.warn('[permissions] getChatMember failed:', error.message);
    return false;
  }
}

function requireAdminIdMessage() {
  return '🔐 <b>این دستور مدیریتی است.</b>\n\nبرای فعال‌سازی، شناسهٔ تلگرام مدیر را در متغیر <code>BOT_ADMIN_IDS</code> در Cloudflare Worker قرار بده. برای دیدن شناسه از دستور <code>/id</code> استفاده کن.';
}

function getWelcomeMessage() {
  return [
    '🌌 <b>ArzPulse · Market Intelligence</b>',
    '<blockquote>داده‌های بازار، نمودارهای تاریخی و گزارش‌های خودکار در یک ربات.</blockquote>',
    '',
    '<b>دستورات سریع</b>',
    `<pre><code>/prices   قیمت‌های بازار
/status   سلامت و تازگی داده
/gold     طلای ۱۸ عیار
/dollar   دلار / تتر
/btc      بیت‌کوین
/eth      اتریوم
/usdt     تتر
/not      نات‌کوین
/crypto   فهرست رمزارزهای جهانی
/stocks   سهام آمریکا
/stock NVDA قیمت یک سهم
/forex    جفت‌ارزهای فارکس
/fx EURUSD یک جفت‌ارز مشخص
/aapl /nvda /tsla /spcx میانبر سهام
/macro    شاخص‌های کلان و محرک‌های بازار
/indices  شاخص‌های جهانی و VIX
/commodities کالاهای جهانی
/sentiment ترس‌وطمع و احساسات بازار
/alerts   تنظیم هشدار خودکار
/alertson فعال‌سازی هشدار
/alertscope انتخاب بازار هشدار
/settings تنظیمات چت
/numbers fa|en قالب اعداد
/currency usd|irr|irt|dual واحد قیمت
/digest 30m|2h گزارش زمان‌بندی‌شده
/digestmarket انتخاب بخش‌های گزارش
/chart    راهنمای نمودار
/chartall نمودارهای منتخب
/refresh  درخواست آپدیت دستی
/help     راهنمای کامل</code></pre>`,
    '<blockquote>نکته: قیمت‌ها اطلاعات بازار هستند و توصیهٔ سرمایه‌گذاری محسوب نمی‌شوند.</blockquote>',
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a>  ·  📈 <a href="https://t.me/ExRateTrackerBot">@ExRateTrackerBot</a>'
  ].join('\n');
}

function getHelpMessage() {
  return [
    '📚 <b>راهنمای ArzPulse</b>',
    '<blockquote>از دستورها در چت خصوصی استفاده کن. در گروه‌ها نام ربات را هم می‌توانی اضافه کنی؛ مثل <code>/prices@ExRateTrackerBot</code>.</blockquote>',
    '',
    '<b>بازار</b>',
    `<pre><code>/prices
/gold
/dollar
/btc
/eth
/usdt
/not
/status
/crypto   رمزارزهای بیشتر + حجم و تغییر جهانی
/stocks   سهام آمریکا (AAPL, NVDA, TSLA, SPCX و ...)
/stock NVDA جزئیات نماد مشخص
/forex    تابلوی فارکس
/fx EURUSD جزئیات یک جفت‌ارز
/aapl /nvda /tsla /spcx میانبر سهام منتخب
/macro    احساسات، دامیننس، فاندینگ و شاخص‌های کلان
/indices  شاخص‌های بورس و VIX
/commodities طلا، نفت، فلزات و انرژی
/sentiment شاخص ترس و طمع
/alerts   وضعیت و تنظیم هشدار خودکار
/alertson فعال‌سازی هشدار
/alertsoff غیرفعال‌سازی هشدار
/alertlevel low|medium|high سطح حساسیت
/alertscope all|stocks|forex|crypto|macro|local دامنهٔ هشدارها
/settings تنظیمات نمایش و گزارش
/numbers fa|en اعداد فارسی/انگلیسی
/currency usd|irr|irt|dual واحد نمایش قیمت
/digest 15m|30m|2h|1d|off گزارش دوره‌ای
/digestmarket all|stocks|forex|crypto|macro|local</code></pre>`,
    '<b>نمودارهای تاریخی</b>',
    `<pre><code>/chart BTC 24h
/chart SOL 7d
/chart BNB 30d
/chart GOLD 7d
/chartall</code></pre>`,
    '<b>مدیریت و نگه‌داری</b>',
    `<pre><code>/refresh  درخواست آپدیت بازار (مدیر مجاز)
/setchannel  ثبت همین گروه/کانال برای گزارش ساعتی
/stopchannel لغو گزارش همین گروه/کانال
/id         شناسهٔ چت و کاربر</code></pre>`,
    '<blockquote>بازه‌های نمودار: <code>24h</code>، <code>7d</code> و <code>30d</code>. داده‌های منابع جهانی ممکن است با تأخیر باشند.</blockquote>',
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد</a>  ·  📈 <a href="https://t.me/ExRateTrackerBot">@ExRateTrackerBot</a>'
  ].join('\n');
}

function getChartHelpMessage() {
  return [
    '📈 <b>راهنمای نمودار</b>',
    '<blockquote>تاریخچهٔ موجود از Snapshotهای واقعی بازار ساخته می‌شود. اگر منبعی داده نداشته باشد، عدد ساختگی تولید نمی‌شود.</blockquote>',
    `<pre><code>/chart BTC 24h
/chart AAPL 7d
/chart NVDA 30d
/chart SPCX 7d
/chart EURUSD 24h
/chart GOLD 7d
/chartall</code></pre>`,
    '<b>نمادها:</b> <code>BTC · ETH · SOL · BNB · GOLD · DOLLAR · AAPL · MSFT · NVDA · TSLA · SPCX · EURUSD · GBPUSD · USDJPY · USDTRY · EURGBP · EURJPY · GBPJPY · USDCNH</code> · سایر نمادهای ثبت‌شدهٔ سهام/فارکس و ماکرو هم پشتیبانی می‌شوند.',
    '<b>بازه‌ها:</b> <code>24h · 7d · 30d</code> · تاریخچه از زمان شروع ثبت دادهٔ هر نماد ساخته می‌شود.' 
  ].join('\n');
}

function localAssetRows(data) {
  const prices = data?.prices || {};
  const definitions = [
    { symbol: 'BTC', label: 'Bitcoin', fa: 'بیت‌کوین', emoji: '₿' },
    { symbol: 'ETH', label: 'Ethereum', fa: 'اتریوم', emoji: '◆' },
    { symbol: 'USDT', label: 'Tether / USD', fa: 'تتر', emoji: '₮' },
    { symbol: 'NOT', label: 'Notcoin', fa: 'نات‌کوین', emoji: '◉' }
  ];
  return definitions.map((asset) => ({ ...asset, data: prices[asset.symbol] || null }));
}

function formatGlobalMarketRow(symbol, item, marketType, data, settings = {}) {
  if (!item || !positive(item.last ?? item.price)) return `⚪ ${symbol} · دادهٔ معتبر موجود نیست`;
  const prefs = normalizeDisplaySettings(settings);
  const price = numeric(item.last ?? item.price);
  const change = Number.isFinite(Number(item.change)) ? formatPercent(item.change) : '—';
  const quote = marketType === 'forex'
    ? formatNumber(price, price < 2 ? 5 : 3, prefs.numberFormat)
    : formatSecurityAmount(price, data, prefs);
  const extra = marketType === 'stock'
    ? `H/L ${formatSecurityAmount(item.high,data,prefs)} / ${formatSecurityAmount(item.low,data,prefs)} · Shares ${formatNumber(item.volume,0,prefs.numberFormat)}${positive(item.trades) ? ` · Trades ${formatNumber(item.trades,0,prefs.numberFormat)}` : ''}${positive(item.vwap) ? ` · VWAP ${formatSecurityAmount(item.vwap,data,prefs)}` : ''}`
    : `H/L ${formatNumber(item.high,5,prefs.numberFormat)} / ${formatNumber(item.low,5,prefs.numberFormat)}`;
  const freshness = `${item.delayed ? ' · تأخیردار' : ''}${item.stale ? ' · آخرین دادهٔ ذخیره‌شده' : ''}`;
  const stamp = item.timestamp || item.fetchedAt;
  const updated = stamp ? ` · ${formatTime(stamp)}` : '';
  return `${changeMark(item.change)} <b>${html(symbol)} · ${html(getSymbolName(symbol))}</b>\n<pre><code>${quote}   ${html(change)}\n${html(extra)}\n${html(item.source || 'Market feed')}${freshness}${html(updated)}</code></pre>`;
}

function generateStocksMessage(data, requestedSymbol = '', settings = {}) {
  const equities = data?.equities || {};
  const symbols = requestedSymbol ? [requestedSymbol.toUpperCase()] : STOCK_SYMBOLS;
  const rows = symbols.filter((symbol) => equities[symbol]).map((symbol) => formatGlobalMarketRow(symbol, equities[symbol], 'stock', data, settings));
  const unavailable = symbols.filter((symbol) => !equities[symbol] || !positive(equities[symbol]?.last));
  return [
    '📈 <b>ArzPulse · US Equities</b>',
    '<blockquote>دادهٔ پیش‌فرض از Yahoo Finance Chart بدون API Key دریافت می‌شود؛ این endpoint رسمی و دارای SLA نیست و ممکن است تأخیر/محدودیت داشته باشد. واحد قیمت طبق تنظیمات همین چت است.</blockquote>',
    ...(rows.length ? rows : ['⚠️ برای نماد درخواستی داده‌ای در Snapshot موجود نیست.']),
    unavailable.length ? `<i>بدون دادهٔ معتبر: ${html(unavailable.join(', '))}</i>` : '',
    `<i>Snapshot: ${html(formatTime(data?.timestamp))}</i>`
  ].filter(Boolean).join('\n\n');
}

function generateForexMessage(data, requestedSymbol = '', settings = {}) {
  const forex = data?.forex || {};
  const symbols = requestedSymbol ? [requestedSymbol.toUpperCase().replace('/', '')] : FOREX_SYMBOLS;
  const rows = symbols.filter((symbol) => forex[symbol]).map((symbol) => formatGlobalMarketRow(symbol, forex[symbol], 'forex', data, settings));
  const unavailable = symbols.filter((symbol) => !forex[symbol] || !positive(forex[symbol]?.last));
  return [
    '💱 <b>ArzPulse · Forex Board</b>',
    '<blockquote>قیمت‌ها نرخ جفت‌ارز هستند، نه مبلغ قابل تبدیل به IRR/USD؛ برای مثال EURUSD یعنی چند دلار در برابر یک یورو. منبع پیش‌فرض Yahoo Finance Chart بدون کلید و با تأخیر احتمالی است.</blockquote>',
    ...(rows.length ? rows : ['⚠️ برای این جفت‌ارز داده‌ای در Snapshot موجود نیست.']),
    unavailable.length ? `<i>بدون دادهٔ معتبر: ${html(unavailable.join(', '))}</i>` : '',
    `<i>Snapshot: ${html(formatTime(data?.timestamp))}</i>`
  ].filter(Boolean).join('\n\n');
}

function generatePricesMessage(data, env, settings = {}, requestedMarkets = ['local','crypto','stocks','forex','macro']) {
  const stale = isDataStale(data, env);
  const prefs = normalizeDisplaySettings(settings);
  const markets = new Set(Array.isArray(requestedMarkets) && requestedMarkets.length ? requestedMarkets : ['local','crypto','stocks','forex','macro']);
  const sections = [
    '📊 <b>ArzPulse · Complete Market Snapshot</b>',
    `<blockquote>آخرین Snapshot: ${html(formatTime(data?.timestamp))}\nتازگی داده: ${html(ageText(data?.timestamp))}\nقالب عدد: ${prefs.numberFormat === 'fa' ? 'فارسی' : 'English'} · واحد قیمت: ${prefs.currency.toUpperCase()}</blockquote>`
  ];
  if (stale) sections.push('<blockquote>⚠️ <b>Snapshot اصلی قدیمی است.</b> مقادیر آخرین دادهٔ ذخیره‌شده هستند؛ مدیر می‌تواند <code>/refresh</code> را اجرا کند.</blockquote>');
  if (data?.hasError) sections.push(`<blockquote>⚠️ ${formatNumber(data.errorCount || data.errorDetails?.length || 0, 0, prefs.numberFormat)} خطای منبع ثبت شده است؛ مقادیر ذخیره‌شده با نشان «قدیمی» مشخص می‌شوند.</blockquote>`);

  if (markets.has('local')) {
    sections.push('🇮🇷 <b>بازار داخلی</b>');
    for (const asset of localAssetRows(data)) {
      const coin = asset.data;
      if (!coin || ![coin.lastPrice, coin.bestBuy, coin.bestSell].some(positive)) {
        sections.push(`⚪ <b>${asset.emoji} ${asset.symbol} · ${asset.fa}</b> · داده موجود نیست`);
        continue;
      }
      const quoteLines = [
        `<b>آخرین قیمت:</b> <code>${html(formatLocalAmount(coin.lastPrice, data, prefs))}</code>`,
        `<b>بهترین خرید:</b> <code>${html(formatLocalAmount(coin.bestBuy, data, prefs))}</code>`,
        `<b>بهترین فروش:</b> <code>${html(formatLocalAmount(coin.bestSell, data, prefs))}</code>`,
        `<b>بیشترین قیمت ۲۴ساعت:</b> <code>${html(formatLocalAmount(coin.high, data, prefs))}</code>`,
        `<b>کمترین قیمت ۲۴ساعت:</b> <code>${html(formatLocalAmount(coin.low, data, prefs))}</code>`,
        `<b>حجم معاملات:</b> <code>${html(formatNumber(coin.volume, 4, prefs.numberFormat))} ${asset.symbol}</code>`,
        `<b>تغییر ۲۴ساعت:</b> <b>${html(formatPercent(coin.change))}</b>`
      ];
      sections.push(`${changeMark(coin.change)} <b>${asset.emoji} ${asset.symbol} · ${asset.fa}</b>${coin.stale ? ' · <i>قدیمی</i>' : ''}\n<blockquote>${quoteLines.join('\n')}</blockquote>`);
    }
    const usdt = numeric(data?.usdtPrice || data?.prices?.USDT?.bestSell);
    sections.push('🥇 <b>طلا و نرخ مرجع</b>');
    sections.push(`<pre><code>18K Gold / gram  ${formatLocalAmount(data?.gold18K, data, prefs)}\nUSDT / IRR       ${formatNumber(usdt, 0, prefs.numberFormat)} ریال\nUSDT / USD       $1.00 approx.</code></pre>`);
    sections.push('<i>تبدیل USD/IRR با نرخ USDT/IRR همین Snapshot تخمینی است و نرخ رسمی اسکناس محسوب نمی‌شود.</i>');
  }

  if (markets.has('stocks')) {
    sections.push('🇺🇸 <b>تمام سهام رصدشدهٔ آمریکا</b>');
    const lines = STOCK_SYMBOLS.map((symbol) => {
      const item = data?.equities?.[symbol];
      if (!item || !positive(item.last)) return `${symbol.padEnd(6)} —`;
      return `${symbol.padEnd(6)} ${formatSecurityAmount(item.last, data, prefs)}  ${formatPercent(item.change)}${item.stale ? '  *stale' : ''}${item.delayed ? '  delayed' : ''}`;
    });
    sections.push(`<pre><code>${lines.join('\n')}</code></pre>`);
    sections.push('<i>منبع پایه بدون کلید: Yahoo Finance Chart؛ قیمت‌ها ممکن است تأخیردار باشند.</i>');
  }

  if (markets.has('forex')) {
    sections.push('💱 <b>تمام جفت‌ارزهای فارکس</b>');
    const lines = FOREX_SYMBOLS.map((symbol) => {
      const item = data?.forex?.[symbol];
      if (!item || !positive(item.last)) return `${symbol.padEnd(8)} —`;
      return `${symbol.padEnd(8)} ${formatNumber(item.last, item.last < 2 ? 5 : 3, prefs.numberFormat)}  ${formatPercent(item.change)}${item.stale ? '  *stale' : ''}${item.delayed ? '  delayed' : ''}`;
    });
    sections.push(`<pre><code>${lines.join('\n')}</code></pre>`);
    sections.push('<i>قیمت FX نسبت تبدیل دو ارز است و با انتخاب USD/IRR/IRT به مبلغ تبدیل نمی‌شود.</i>');
  }

  if (markets.has('crypto')) {
    sections.push('🪙 <b>رمزارزهای جهانی</b>');
    const cryptoLines = GLOBAL_CRYPTOS.map((symbol) => {
      const item = data?.globalCrypto?.[symbol];
      if (!item || !positive(item.last)) return `${symbol.padEnd(6)} —`;
      return `${symbol.padEnd(6)} ${formatSecurityAmount(item.last, data, prefs)}  ${formatPercent(item.change)}  Vol ${formatCompactUsd(item.volumeUsd, prefs.numberFormat)}`;
    });
    sections.push(`<pre><code>${cryptoLines.join('\n')}</code></pre>`);
  }

  if (markets.has('macro')) {
    sections.push('🌍 <b>شاخص‌ها و کالاهای جهانی</b>');
    const symbols = [...INDEX_SYMBOLS.filter((symbol) => symbol !== 'US10Y'), ...COMMODITY_SYMBOLS, 'US10Y'];
    const lines = symbols.map((symbol) => {
      const item = data?.market?.[symbol];
      if (!item || !positive(item.last)) return `${symbol.padEnd(10)} —`;
      const usdCommodity = ['BRENT','WTI','XAUUSD','SILVER','NATGAS','COPPER','PLATINUM','PALLADIUM'].includes(symbol);
      const displayPrice = usdCommodity ? formatSecurityAmount(item.last, data, prefs) : symbol === 'US10Y' ? `${formatNumber(item.last, 3, prefs.numberFormat)}%` : `${formatNumber(item.last, 2, prefs.numberFormat)} pts`;
      return `${symbol.padEnd(10)} ${displayPrice}  ${formatPercent(item.change)}${item.stale ? '  *stale' : ''}`;
    });
    sections.push(`<pre><code>${lines.join('\n')}</code></pre>`);
  }

  const context = data?.marketContext || {};
  if (markets.has('crypto') || markets.has('macro')) {
    const fg = context.fearGreed, global = context.global;
    sections.push('🧭 <b>محرک‌های کلیدی بازار</b>');
    sections.push(`<pre><code>Fear & Greed    ${fg ? `${formatNumber(fg.value,0,prefs.numberFormat)}/100 · ${html(fg.classification || '')}` : '—'}\nBTC dominance   ${positive(global?.btcDominance) ? `${formatNumber(global.btcDominance,2,prefs.numberFormat)}%` : '—'}\nETH dominance   ${positive(global?.ethDominance) ? `${formatNumber(global.ethDominance,2,prefs.numberFormat)}%` : '—'}\nGlobal cap      ${formatCompactUsd(global?.totalMarketCapUsd, prefs.numberFormat)}\n24h volume      ${formatCompactUsd(global?.totalVolume24hUsd, prefs.numberFormat)}\nBTC funding     ${context.derivatives?.BTC ? formatPercent(numeric(context.derivatives.BTC.fundingRate) * 100) : '—'}</code></pre>`);
  }
  sections.push('━━━━━━━━━━━━━━━━━━\n🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a> · جزئیات: <code>/crypto</code> <code>/stocks</code> <code>/forex</code> <code>/macro</code>');
  return sections.join('\n\n');
}

function formatCompactUsd(value, numberFormat = 'fa') {
  const n = numeric(value);
  if (!positive(n)) return '—';
  if (n >= 1e12) return `$${formatNumber(n / 1e12, 2, numberFormat)}T`;
  if (n >= 1e9) return `$${formatNumber(n / 1e9, 2, numberFormat)}B`;
  if (n >= 1e6) return `$${formatNumber(n / 1e6, 2, numberFormat)}M`;
  if (n >= 1e3) return `$${formatNumber(n / 1e3, 2, numberFormat)}K`;
  return `$${formatNumber(n, n < 1 ? 6 : 2, numberFormat)}`;
}

function globalCryptoLine(symbol, item, data, settings = {}) {
  const usd = numeric(item?.last);
  if (!positive(usd)) return '';
  const priceText = formatSecurityAmount(usd, data, settings);
  const change = formatPercent(item.change);
  const mark = numeric(item.change) > 0 ? '🟢' : numeric(item.change) < 0 ? '🔴' : '⚪';
  return `${mark} <code>${symbol.padEnd(5)}</code> <b>${priceText}</b> · ${change} · Vol ${formatCompactUsd(item.volumeUsd, normalizeDisplaySettings(settings).numberFormat)}${item.stale ? ' · stale' : ''}`;
}

function generateCryptoMessage(data, settings = {}) {
  const sourceData = data?.globalCrypto || {};
  const rows = GLOBAL_CRYPTOS.map((symbol) => ({ symbol, item: sourceData[symbol] }))
    .filter((x) => x.item && positive(x.item.last))
    .sort((a, b) => Number(b.item.volumeUsd || 0) - Number(a.item.volumeUsd || 0));
  const lines = rows.map(({ symbol, item }) => globalCryptoLine(symbol, item, data, settings));
  const freshCount = rows.filter(({ item }) => !item.stale).length;
  return [
    '🪙 <b>ArzPulse · Global Crypto Board</b>',
    `<blockquote>نماد معتبر: <b>${formatNumber(rows.length, 0, settings.numberFormat || 'fa')}</b> · داده تازه: <b>${formatNumber(freshCount, 0, settings.numberFormat || 'fa')}</b> · واحد قیمت: ${html(normalizeDisplaySettings(settings).currency.toUpperCase())}</blockquote>`,
    lines.join('\n'),
    '<blockquote>قیمت جهانی از Binance Spot است؛ تبدیل‌های IRR/IRT بر پایهٔ نرخ USDT/IRR همان Snapshot تخمینی‌اند. حجم نشان‌داده‌شده حجم جفت USDT است، نه کل همهٔ صرافی‌ها.</blockquote>',
    `<blockquote>Snapshot: <code>${html(formatTime(data?.timestamp))}</code> · منبع قیمت: <a href="https://www.binance.com/en/markets">Binance Markets</a></blockquote>`,
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a>'
  ].join('\n\n');
}

function generateMacroCategoryMessage(data, category, settings = {}, requestedSymbol = '') {
  const prefs = normalizeDisplaySettings(settings);
  const isIndex = category === 'indices';
  const symbols = isIndex ? INDEX_SYMBOLS : COMMODITY_SYMBOLS;
  const list = requestedSymbol ? symbols.filter((symbol) => symbol === requestedSymbol) : symbols;
  if (requestedSymbol && !list.length) return `⚠️ نماد ${html(requestedSymbol)} در این بخش پشتیبانی نمی‌شود.`;
  const rows = list.map((symbol) => {
    const item = data?.market?.[symbol];
    if (!item || !positive(item.last)) return `${symbol.padEnd(10)} —`;
    const price = isIndex
      ? (symbol === 'US10Y' ? `${formatNumber(item.last, 3, prefs.numberFormat)}%` : `${formatNumber(item.last, 2, prefs.numberFormat)} pts`)
      : formatSecurityAmount(item.last, data, prefs);
    return `${symbol.padEnd(10)} ${price}  ${formatPercent(item.change)}${item.stale ? '  *stale' : ''}`;
  });
  const title = isIndex ? '📊 ArzPulse · Global Indices' : '🛢 ArzPulse · Global Commodities';
  const unitNote = isIndex
    ? 'شاخص‌ها با واحد points و بازده اوراق ۱۰ساله با درصد نمایش داده می‌شود؛ این مقادیر قیمت پولی نیستند.'
    : 'کالاهای جهانی بر اساس قیمت‌گذاری USD منبع، با واحد انتخابی و تبدیل تقریبی USDT/IRR نمایش داده می‌شوند.';
  return [title, `<blockquote>Snapshot: <code>${html(formatTime(data?.timestamp))}</code> · واحد: ${prefs.currency.toUpperCase()}</blockquote>`, `<pre><code>${rows.join('\n')}</code></pre>`, `<i>${unitNote}</i>`, '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a>'].join('\n\n');
}

function generateMacroMessage(data, settings = {}) {
  const prefs = normalizeDisplaySettings(settings);
  const context = data?.marketContext || {};
  const fg = context.fearGreed;
  const global = context.global;
  const crypto = Object.entries(data?.globalCrypto || {}).map(([symbol, item]) => ({ symbol, ...item })).filter((x) => positive(x.last) && !x.stale);
  const up = crypto.filter((x) => numeric(x.change) > 0).length;
  const down = crypto.filter((x) => numeric(x.change) < 0).length;
  const flat = Math.max(0, crypto.length - up - down);
  const derivatives = context.derivatives || {};
  const fundingLine = ['BTC', 'ETH'].map((symbol) => {
    const item = derivatives[symbol];
    return item ? `${symbol}: ${formatPercent(numeric(item.fundingRate) * 100)} / 8h` : `${symbol}: —`;
  }).join(' · ');
  const marketSymbols = [...INDEX_SYMBOLS.filter((symbol) => symbol !== 'US10Y'), ...COMMODITY_SYMBOLS, 'US10Y'];
  const marketLines = marketSymbols.map((key) => ({ key, item: data?.market?.[key] }))
    .filter((x) => positive(x.item?.last))
    .map((x) => { const isCommodity = COMMODITY_SYMBOLS.includes(x.key); const value = isCommodity ? formatSecurityAmount(x.item.last, data, prefs) : x.key === 'US10Y' ? `${formatNumber(x.item.last, 3, prefs.numberFormat)}%` : `${formatNumber(x.item.last, 2, prefs.numberFormat)} pts`; return `${x.key.padEnd(10)} ${value} · ${formatPercent(x.item.change)}${x.item.stale ? ' *' : ''}`; });
  const rows = [
    '🧭 <b>ArzPulse · Market Drivers</b>',
    `<blockquote>Snapshot: <code>${html(formatTime(data?.timestamp))}</code> · ${isDataStale(data, {}) ? '⚠️ دادهٔ اصلی ممکن است قدیمی باشد' : 'دادهٔ اصلی تازه است'}</blockquote>`,
    '🧠 <b>Sentiment & Crypto Market</b>',
    `<pre><code>Fear & Greed       ${fg ? `${formatNumber(fg.value, 0)}/100 · ${html(fg.classification || '')}${fg.stale ? ' *' : ''}` : '—'}
Yesterday          ${fg?.yesterday ? `${formatNumber(fg.yesterday.value, 0)}/100 · ${html(fg.yesterday.classification || '')}` : '—'}
Total market cap   ${formatCompactUsd(global?.totalMarketCapUsd, prefs.numberFormat)}
24h global volume  ${formatCompactUsd(global?.totalVolume24hUsd, prefs.numberFormat)}
BTC dominance      ${positive(global?.btcDominance) ? `${formatNumber(global.btcDominance, 2)}%` : '—'}
ETH dominance      ${positive(global?.ethDominance) ? `${formatNumber(global.ethDominance, 2)}%` : '—'}
Market cap 24h     ${formatPercent(global?.marketCapChange24h)}
Global breadth     ${formatNumber(up, 0)} up / ${formatNumber(down, 0)} down / ${formatNumber(flat, 0)} flat</code></pre>`,
    '📉 <b>Derivatives positioning</b>',
    `<pre><code>${html(fundingLine)}
BTC open interest  ${formatCompactUsd(derivatives.BTC?.openInterestUsd, prefs.numberFormat)}
BTC mark / index   ${positive(derivatives.BTC?.markPrice) ? formatNumber(derivatives.BTC.markPrice, 2) : '—'} / ${positive(derivatives.BTC?.indexPrice) ? formatNumber(derivatives.BTC.indexPrice, 2) : '—'}</code></pre>`,
    '🌐 <b>Macro & Commodities</b>',
    `<pre><code>${html(marketLines.join('\n') || 'Global macro data unavailable')}</code></pre>`,
    '<blockquote>Funding rates are per settlement period (typically 8h) and may be annualized differently by platforms. Positive rates often indicate longs pay shorts; open interest is position notional, not net directional exposure. Fear & Greed is from Alternative.me and must be interpreted as sentiment, not a prediction.</blockquote>',
    `<blockquote>Sources: <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me</a> · <a href="https://www.binance.com/en/markets">Binance</a> · <a href="https://www.coingecko.com/">CoinGecko</a> · macro quotes may be delayed.</blockquote>`,
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a>'
  ];
  return rows.join('\n\n');
}

function generateSentimentMessage(data) {
  const context = data?.marketContext || {};
  const fg = context.fearGreed;
  const crypto = Object.entries(data?.globalCrypto || {}).map(([symbol, item]) => ({ symbol, ...item })).filter((x) => positive(x.last) && !x.stale);
  const up = crypto.filter((x) => numeric(x.change) > 0).length;
  const down = crypto.filter((x) => numeric(x.change) < 0).length;
  return [
    '🧠 <b>ArzPulse · Market Sentiment</b>',
    fg ? `<blockquote>Fear & Greed: <b>${formatNumber(fg.value, 0)}/100 · ${html(fg.classification || 'Unknown')}</b>${fg.stale ? ' · ⚠️ stale' : ''}\nYesterday: ${fg.yesterday ? `${formatNumber(fg.yesterday.value, 0)}/100 · ${html(fg.yesterday.classification || '')}` : '—'}\nUpdated: ${html(formatTime(fg.timestamp))}</blockquote>` : '<blockquote>Fear & Greed currently unavailable.</blockquote>',
    `<pre><code>Global crypto breadth  ${formatNumber(up, 0)} up / ${formatNumber(down, 0)} down
BTC dominance          ${positive(context.global?.btcDominance) ? `${formatNumber(context.global.btcDominance, 2)}%` : '—'}
ETH dominance          ${positive(context.global?.ethDominance) ? `${formatNumber(context.global.ethDominance, 2)}%` : '—'}
BTC funding             ${context.derivatives?.BTC ? formatPercent(numeric(context.derivatives.BTC.fundingRate) * 100) : '—'}
ETH funding             ${context.derivatives?.ETH ? formatPercent(numeric(context.derivatives.ETH.fundingRate) * 100) : '—'}</code></pre>`,
    '<blockquote>شاخص ترس و طمع روزانه به‌روزرسانی می‌شود؛ سایر داده‌ها ممکن است سریع‌تر عوض شوند. این شاخص به‌تنهایی سیگنال خریدوفروش نیست. منبع: <a href="https://alternative.me/crypto/fear-and-greed-index/">Alternative.me</a>.</blockquote>'
  ].join('\n\n');
}

function generateGlobalCryptoSingleMessage(symbol, data, env, settings = {}) {
  const prefs = normalizeDisplaySettings(settings);
  const item = data?.globalCrypto?.[symbol];
  if (!item || !positive(item.last)) return `⚠️ دادهٔ جهانی ${html(symbol)} فعلاً در Snapshot موجود نیست. دستور <code>/crypto</code> را برای فهرست بازار بفرست.`;
  const rate = getUsdtIrrRate(data);
  const localEstimate = formatSecurityAmount(item.last, data, prefs);
  return [
    `${changeMark(item.change)} <b>${html(GLOBAL_CRYPTO_NAMES[symbol] || symbol)} · ${html(symbol)}</b>`,
    `<blockquote>قیمت جهانی (USD): <code>$${formatNumber(item.last, numeric(item.last) < 0.01 ? 8 : 4, prefs.numberFormat)}</code>\nقیمت با واحد انتخابی: <code>${localEstimate}</code>\nتغییر ۲۴ ساعت: <b>${formatPercent(item.change)}</b></blockquote>`,
    `<pre><code>24h high       ${formatSecurityAmount(item.high, data, prefs)}
24h low        ${formatSecurityAmount(item.low, data, prefs)}
Weighted avg   ${formatSecurityAmount(item.weightedAverage, data, prefs)}
Bid / Ask      ${formatSecurityAmount(item.bid, data, prefs)} / ${formatSecurityAmount(item.ask, data, prefs)}
Base volume    ${formatNumber(item.volumeBase, 4)} ${html(symbol)}
Quote volume   ${formatCompactUsd(item.volumeUsd, prefs.numberFormat)}
Trades         ${formatNumber(item.trades, 0)}
Source         Binance Spot
Updated        ${html(formatTime(item.timestamp))}</code></pre>`,
    item.stale ? '<blockquote>⚠️ آخرین رکورد این نماد از Snapshot قبلی نگه داشته شده است.</blockquote>' : '',
    '<blockquote>معادل IRR برآوردی است و از نرخ USDT/IRR نوبیتکس استفاده می‌کند؛ قیمت جهانی معادل قیمت خریدوفروش در صرافی ایرانی نیست.</blockquote>'
  ].filter(Boolean).join('\n\n');
}

function generateGoldMessage(data, env, settings = {}) {
  const stale = isDataStale(data, env) || Boolean(data?.derivedStale?.gold18K);
  const prefs = normalizeDisplaySettings(settings);
  const usdtIrrRate = getUsdtIrrRate(data);
  return [
    '🥇 <b>ArzPulse · 18K Gold</b>',
    `<blockquote>هر گرم طلای ۱۸ عیار\n<code>${formatLocalAmount(data?.gold18K, data, settings)}</code></blockquote>`,
    `<pre><code>USDT / IRR   ${formatNumber(data?.usdtPrice || data?.prices?.USDT?.bestSell,0,prefs.numberFormat)} ریال
USDT / USD   $1.00 approx.
XAUT / USDT  ${formatNumber(data?.prices?.XAUT?.bestSell,4,prefs.numberFormat)} USD
Update       ${html(formatTime(data?.timestamp))}</code></pre>`,
    '<blockquote>معادل دلاری طلا با نرخ USDT/IRR همین Snapshot محاسبه می‌شود و تقریبی است.</blockquote>',
    '<blockquote>فرمول محاسبه: (XAUT/USDT × USDT/IRR ÷ 31.1034768) × 0.75. نتیجه تخمینی است و جایگزین نرخ رسمی بازار طلا نیست.</blockquote>',
    stale ? '<blockquote>⚠️ حداقل یکی از داده‌های مورد استفاده قدیمی است.</blockquote>' : '',
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">ArzPulse Dashboard</a>'
  ].filter(Boolean).join('\n\n');
}

function generateSingleAssetMessage(coin, name, symbol, env, data, settings = {}) {
  const prefs = normalizeDisplaySettings(settings);
  const usdtIrrRate = getUsdtIrrRate(data);
  if (!coin || ![coin.lastPrice, coin.bestBuy, coin.bestSell].some(positive)) {
    return `⚠️ <b>${html(name)} (${html(symbol)})</b>\n<blockquote>در آخرین Snapshot دادهٔ قابل استفاده‌ای وجود ندارد.</blockquote>`;
  }
  const stale = Boolean(coin.stale);
  return [
    `${changeMark(coin.change)} <b>${html(name)} · ${html(symbol)}</b>`,
    `<blockquote>قیمت آخر: <code>${formatLocalAmount(coin.lastPrice, data, settings)}</code>\nتغییر ۲۴ ساعت: <b>${formatPercent(coin.change)}</b></blockquote>`,
    `<pre><code>Best buy  ${formatLocalAmount(coin.bestBuy, data, settings)}
Best sell ${formatLocalAmount(coin.bestSell, data, settings)}
Day high  ${formatLocalAmount(coin.high, data, settings)}
Day low   ${formatLocalAmount(coin.low, data, settings)}
Volume    ${formatNumber(coin.volume, 4, prefs.numberFormat)} ${html(symbol)}</code></pre>`,
    '<blockquote>معادل دلاری تخمینی و بر پایه نرخ USDT/IRR همین Snapshot است.</blockquote>',
    data?.globalCrypto?.[symbol] ? `<blockquote>🌍 <b>مقایسه بازار جهانی</b>\nقیمت Binance: <code>$${formatNumber(data.globalCrypto[symbol].last, numeric(data.globalCrypto[symbol].last) < 0.01 ? 8 : 4, prefs.numberFormat)}</code> · تغییر جهانی: <b>${formatPercent(data.globalCrypto[symbol].change)}</b>\nحجم جهانی ۲۴ساعت: <code>${formatCompactUsd(data.globalCrypto[symbol].volumeUsd, prefs.numberFormat)}</code> · معاملات: <code>${formatNumber(data.globalCrypto[symbol].trades, 0, prefs.numberFormat)}</code></blockquote>` : '',
    stale || isDataStale({ timestamp: coin.fetchedAt }, env) ? '<blockquote>⚠️ اطلاعات این دارایی ممکن است قدیمی باشد.</blockquote>' : '',
    '🌐 <a href="https://mehrdadmb2.github.io/ArzPulse/">داشبورد ArzPulse</a>'
  ].filter(Boolean).join('\n\n');
}

function historyValue(symbol, item) {
  if (symbol === 'GOLD') return numeric(item?.GOLD18K);
  if (symbol === 'DOLLAR') return numeric(item?.DOLLAR || item?.USDT);
  return numeric(item?.[symbol]);
}

function dateKey(date) { return date.toISOString().slice(0, 10); }

async function fetchHistoryForSymbol(symbol, days = 30) {
  const dayCount = clampInt(days, 30, 1, MAX_HISTORY_DAYS + 2);
  const today = new Date();
  const urls = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    const date = new Date(today.getTime());
    date.setUTCDate(date.getUTCDate() - offset);
    urls.push(`${HISTORY_BASE}${dateKey(date)}.json`);
  }

  const dailyResults = await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetchWithTimeout(url, { cache: 'no-store', headers: { 'Accept': 'application/json' } }, HTTP_TIMEOUT_MS);
      if (!response.ok) return null;
      const json = await response.json();
      return Array.isArray(json) ? json : null;
    } catch (error) {
      console.warn('[history] file unavailable:', url.split('/').pop(), error.message);
      return null;
    }
  }));

  const dedupe = new Map();
  for (const rows of dailyResults) {
    if (!rows) continue;
    for (const row of rows) {
      const timestamp = Date.parse(row?.time || '');
      const value = historyValue(symbol, row);
      if (!Number.isFinite(timestamp) || !positive(value)) continue;
      dedupe.set(timestamp, { time: new Date(timestamp), value });
    }
  }
  const points = [...dedupe.values()].sort((a, b) => a.time - b.time);
  return { values: points.map((point) => point.value), times: points.map((point) => point.time), count: points.length };
}

function filterHistoryToPeriod(history, period) {
  const durations = { '24h': 24 * 3600000, '7d': 7 * 86400000, '30d': 30 * 86400000 };
  const cutoff = Date.now() - durations[period];
  const rows = history.times.map((time, index) => ({ time, value: history.values[index] }))
    .filter((row) => row.time.getTime() >= cutoff && positive(row.value));
  // Keep two prior points as a graceful fallback if today's partial file is sparse.
  const selected = rows.length >= (period === '24h' ? 5 : 2) ? rows : history.times.map((time, index) => ({ time, value: history.values[index] })).filter((row) => positive(row.value)).slice(-Math.max(10, rows.length));
  return { values: selected.map((row) => row.value), times: selected.map((row) => row.time), count: selected.length };
}

function makeChartConfig(symbol, period, values, times) {
  const info = COLORS[symbol] || { line: '#67e8f9', fill: 'rgba(103,232,249,0.16)', fa: getSymbolName(symbol) };
  const maxPoints = period === '24h' ? 130 : 100;
  const step = Math.max(1, Math.ceil(values.length / maxPoints));
  const sampledValues = values.filter((_, index) => index % step === 0);
  const sampledTimes = times.filter((_, index) => index % step === 0);
  if (sampledValues.length && sampledValues.at(-1) !== values.at(-1)) {
    sampledValues.push(values.at(-1));
    sampledTimes.push(times.at(-1));
  }
  const labels = sampledTimes.map((time) => period === '24h'
    ? time.toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' })
    : time.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', month: '2-digit', day: '2-digit' }));
  return {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: `${info.fa || getSymbolName(symbol)} (${symbol})`,
        data: sampledValues,
        borderColor: info.line,
        backgroundColor: info.fill,
        pointBackgroundColor: info.line,
        pointRadius: sampledValues.length > 70 ? 0 : 2,
        pointHoverRadius: 5,
        borderWidth: 3,
        fill: true,
        tension: 0.28
      }]
    },
    options: {
      responsive: false,
      animation: false,
      plugins: {
        legend: { display: true, labels: { color: '#e5e7eb', font: { family: 'Vazirmatn, Arial', size: 13 } } },
        title: {
          display: true,
          text: `${getSymbolName(symbol)} · ${period}`,
          color: '#f9fafb',
          font: { family: 'Vazirmatn, Arial', size: 18, weight: 'bold' }
        },
        subtitle: { display: true, text: 'ArzPulse historical snapshots · not investment advice', color: '#9ca3af' },
        tooltip: { enabled: true }
      },
      scales: {
        x: { grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9ca3af', maxTicksLimit: 12, maxRotation: 0 } },
        y: {
          grid: { color: 'rgba(255,255,255,0.06)' },
          ticks: { color: '#9ca3af', callback: (value) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }) }
        }
      },
      interaction: { intersect: false, mode: 'index' }
    }
  };
}

async function renderChartPng(symbol, period, history) {
  if (!history?.count || history.count < 2) throw new Error('برای این نمودار نقاط تاریخی کافی وجود ندارد.');
  const chart = makeChartConfig(symbol, period, history.values, history.times);
  const response = await fetchWithTimeout(QUICKCHART_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'image/png' },
    body: JSON.stringify({ chart, width: 1100, height: 640, format: 'png', backgroundColor: '#111827', devicePixelRatio: 2 })
  }, QUICKCHART_TIMEOUT_MS);
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error(`QuickChart HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('image/')) throw new Error(`QuickChart returned ${contentType || 'an unknown content type'} instead of an image`);
  return new Uint8Array(await response.arrayBuffer());
}

async function sendPhotoBytes(chatId, bytes, caption, token) {
  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption.slice(0, 1024));
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([bytes], { type: 'image/png' }), 'arzpulse-chart.png');
    const response = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form }, 7000);
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      console.error('[sendPhoto] Telegram error:', response.status, result?.description || 'unknown error');
      return false;
    }
    return true;
  } catch (error) {
    console.error('[sendPhoto] failed:', error.message);
    return false;
  }
}


async function sendMediaGroupBytes(chatId, items, token) {
  if (!Array.isArray(items) || items.length < 2 || items.length > 10) throw new Error('sendMediaGroup requires 2–10 images.');
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const media = items.map((item, index) => ({
    type: 'photo', media: `attach://chart${index}`,
    caption: String(item.caption || '').slice(0, 950), parse_mode: 'HTML'
  }));
  form.append('media', JSON.stringify(media));
  items.forEach((item, index) => form.append(`chart${index}`, new Blob([item.bytes], { type: 'image/png' }), `arzpulse-${index + 1}.png`));
  const response = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMediaGroup`, { method: 'POST', body: form }, 7000);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) {
    const description = result?.description || `Telegram API HTTP ${response.status}`;
    console.error('[sendMediaGroup] failed:', response.status, description);
    throw new Error(description);
  }
  return result.result;
}

const GITHUB_DISPATCH_STATUS_KEY = 'system:github-dispatch:last:v1';
const GITHUB_DISPATCH_MAX_ATTEMPTS = 4;
const GITHUB_DISPATCH_TIMEOUT_MS = 12000;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(response, attempt) {
  const retryAfter = Number(response?.headers?.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(10000, Math.max(1000, retryAfter * 1000));
  const reset = Number(response?.headers?.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const untilReset = reset * 1000 - Date.now();
    if (untilReset > 0 && untilReset < 10000) return Math.max(1000, untilReset);
  }
  return Math.min(8000, 1000 * (2 ** (attempt - 1)));
}

function isRetryableGitHubResponse(response, detail = '') {
  if ([408, 425, 429, 500, 502, 503, 504].includes(response.status)) return true;
  if (response.status !== 403) return false;
  const retryAfter = response.headers.get('retry-after');
  const remaining = response.headers.get('x-ratelimit-remaining');
  return Boolean(retryAfter) || remaining === '0' || /secondary rate limit|abuse detection|rate limit exceeded/i.test(detail);
}

async function saveGitHubDispatchStatus(env, status) {
  if (!env.SETTINGS_KV) return;
  try {
    await env.SETTINGS_KV.put(GITHUB_DISPATCH_STATUS_KEY, JSON.stringify(status), { expirationTtl: 60 * 60 * 24 * 30 });
  } catch (error) {
    console.error('[github-dispatch] status persistence failed:', String(error?.message || error).slice(0, 180));
  }
}

async function readGitHubDispatchStatus(env) {
  if (!env.SETTINGS_KV) return null;
  try {
    const value = await env.SETTINGS_KV.get(GITHUB_DISPATCH_STATUS_KEY, { type: 'json' });
    if (!value || typeof value !== 'object') return null;
    const at = Date.parse(value.at || '');
    return {
      ...value,
      ageSeconds: Number.isFinite(at) ? Math.max(0, Math.floor((Date.now() - at) / 1000)) : null
    };
  } catch (error) {
    console.error('[github-dispatch] status read failed:', String(error?.message || error).slice(0, 180));
    return null;
  }
}

async function dispatchGitHubUpdate(env, reason = 'manual') {
  const owner = String(env.GITHUB_OWNER || 'mehrdadmb2').trim();
  const repo = String(env.GITHUB_REPO || 'ArzPulse').trim();
  const workflow = String(env.GITHUB_WORKFLOW || 'update-prices.yml').trim();
  const ref = String(env.GITHUB_REF || 'main').trim();
  if (!env.GITHUB_TOKEN) throw new Error('Secret GITHUB_TOKEN is not configured');
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) || !/^[A-Za-z0-9_.-]+\.ya?ml$/.test(workflow) || !/^[A-Za-z0-9_./-]+$/.test(ref)) {
    throw new Error('GitHub workflow configuration contains invalid values');
  }

  const endpoint = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const startedAt = Date.now();
  let lastError;
  for (let attempt = 1; attempt <= GITHUB_DISPATCH_MAX_ATTEMPTS; attempt += 1) {
    let response;
    let detail = '';
    try {
      response = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'ArzPulse-Telegram-Worker'
        },
        body: JSON.stringify({ ref, inputs: { reason: String(reason || 'manual').slice(0, 100) } })
      }, GITHUB_DISPATCH_TIMEOUT_MS);

      // GitHub workflow_dispatch returns 204 on success.
      if (response.status === 204) {
        const result = {
          accepted: true,
          status: 'accepted',
          at: new Date().toISOString(),
          reason,
          repository: `${owner}/${repo}`,
          workflow,
          ref,
          attempts: attempt,
          httpStatus: 204,
          durationMs: Date.now() - startedAt
        };
        logBotEvent('info', 'github_workflow_dispatch_accepted', result);
        return result;
      }

      detail = (await response.text().catch(() => '')).slice(0, 400);
      lastError = new Error(`GitHub workflow dispatch failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      lastError.httpStatus = response.status;
      console.error('[github-dispatch] attempt failed:', attempt, response.status, detail);

      if (response.status === 401) {
        const fatal = new Error('GitHub authentication failed (401); replace GITHUB_TOKEN with a valid token.');
        fatal.httpStatus = 401;
        throw fatal;
      }
      if (response.status === 404) {
        const fatal = new Error('GitHub workflow was not found (404); verify repository, workflow filename and ref.');
        fatal.httpStatus = 404;
        throw fatal;
      }
      if (response.status === 403 && !isRetryableGitHubResponse(response, detail)) {
        const fatal = new Error('GitHub denied workflow_dispatch (403); grant the token Actions: write access to this repository and check organization policies.');
        fatal.httpStatus = 403;
        throw fatal;
      }
      if (!isRetryableGitHubResponse(response, detail)) throw lastError;

      if (attempt < GITHUB_DISPATCH_MAX_ATTEMPTS) {
        const waitMs = retryDelayMs(response, attempt);
        logBotEvent('warn', 'github_workflow_dispatch_retry', {
          attempt,
          nextAttempt: attempt + 1,
          httpStatus: response.status,
          waitMs
        });
        await delay(waitMs);
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const failedStatus = Number(lastError.httpStatus || 0);
      const retryableStatus = [408, 425, 429, 500, 502, 503, 504].includes(failedStatus) ||
        (failedStatus === 403 && /rate limit|abuse detection/i.test(lastError.message));
      if (failedStatus && !retryableStatus) throw lastError;
      if (attempt < GITHUB_DISPATCH_MAX_ATTEMPTS) {
        const waitMs = Math.min(8000, 1000 * (2 ** (attempt - 1)));
        logBotEvent('warn', 'github_workflow_dispatch_network_retry', {
          attempt,
          nextAttempt: attempt + 1,
          error: String(lastError.message || lastError).slice(0, 180),
          waitMs
        });
        await delay(waitMs);
      }
    }
  }

  throw new Error(`GitHub workflow dispatch failed after ${GITHUB_DISPATCH_MAX_ATTEMPTS} attempts: ${String(lastError?.message || lastError || 'unknown error').slice(0, 260)}`);
}

async function requestRefreshLock(env) {
  if (!env.SETTINGS_KV) throw new Error('SETTINGS_KV binding is missing; manual refresh lock cannot be safely enforced.');
  const now = Date.now();
  try {
    const current = await env.SETTINGS_KV.get(REFRESH_LOCK_KEY, { type: 'json' });
    if (current?.until && Number(current.until) > now) {
      const remaining = Math.ceil((Number(current.until) - now) / 1000);
      return { acquired: false, remaining };
    }
    await env.SETTINGS_KV.put(REFRESH_LOCK_KEY, JSON.stringify({ until: now + REFRESH_LOCK_SECONDS * 1000, at: new Date(now).toISOString() }), { expirationTtl: REFRESH_LOCK_SECONDS });
    return { acquired: true, remaining: 0 };
  } catch (error) {
    console.error('[kv] refresh lock failed:', error.message);
    throw new Error('KV is temporarily unavailable. The automatic five-minute updater remains responsible for scheduled updates; retry manual refresh later.');
  }
}

async function requestRefreshForUser(message, env) {
  if (!isConfiguredAdmin(message.from, env)) {
    await sendMessage(message.chat.id, requireAdminIdMessage(), env.TELEGRAM_BOT_TOKEN);
    return;
  }
  let lock;
  try { lock = await requestRefreshLock(env); }
  catch (error) {
    await sendMessage(message.chat.id, `⚠️ <b>درخواست آپدیت پذیرفته نشد.</b>\n<blockquote>${html(error.message)}</blockquote>`, env.TELEGRAM_BOT_TOKEN);
    return;
  }
  if (!lock.acquired) {
    await sendMessage(message.chat.id, `⏳ <b>یک درخواست تازه ثبت شده است.</b>\n<blockquote>برای جلوگیری از اجرای تکراری، حدود ${formatNumber(Math.ceil(lock.remaining / 60), 0)} دقیقه صبر کن.</blockquote>`, env.TELEGRAM_BOT_TOKEN);
    return;
  }
  try {
    await dispatchGitHubUpdate(env);
    await sendMessage(message.chat.id, '✅ <b>درخواست به‌روزرسانی ثبت شد.</b>\n<blockquote>جمع‌آوری داده در GitHub Actions به‌صورت غیرهم‌زمان انجام می‌شود. برای بررسی نتیجه از <code>/status</code> استفاده کن؛ این پیام به معنی پایان موفق جمع‌آوری نیست.</blockquote>', env.TELEGRAM_BOT_TOKEN);
  } catch (error) {
    await sendMessage(message.chat.id, `❌ <b>GitHub Actions اجرا نشد.</b>\n<blockquote>${html(error.message)}</blockquote>`, env.TELEGRAM_BOT_TOKEN);
  }
}

async function commandChart(message, symbol, period, token) {
  const supportedSymbols = new Set([...GLOBAL_CRYPTOS, ...STOCK_SYMBOLS, ...FOREX_SYMBOLS, 'USDT', 'NOT', 'GOLD', 'DOLLAR', 'BRENT', 'WTI', 'XAUUSD', 'SILVER', 'SP500', 'NASDAQ', 'DXY', 'DOW', 'RUSSELL2000', 'VIX', 'NIKKEI', 'FTSE100', 'DAX', 'HANGSENG', 'NATGAS', 'COPPER', 'PLATINUM', 'PALLADIUM', 'US10Y']);
  const supportedPeriods = new Set(['24h', '7d', '30d']);
  if (!supportedSymbols.has(symbol) || !supportedPeriods.has(period)) {
    await sendMessage(message.chat.id, `${getChartHelpMessage()}\n\n⚠️ <b>نماد یا بازه معتبر نیست.</b>`, token);
    return;
  }
  const waitId = await sendMessage(message.chat.id, `⏳ <b>در حال آماده‌سازی نمودار ${html(getSymbolName(symbol))}</b>\n<blockquote>بازه: <code>${html(period)}</code> · دادهٔ تاریخی واقعی</blockquote>`, token);
  if (!waitId) return;
  try {
    const days = period === '24h' ? 2 : period === '7d' ? 8 : 30;
    const fetched = await fetchHistoryForSymbol(symbol, days);
    const history = filterHistoryToPeriod(fetched, period);
    const minimum = period === '24h' ? 5 : 2;
    if (history.count < minimum) throw new Error(`نقاط تاریخی کافی نیست (${history.count}/${minimum}). پس از ثبت Snapshotهای بیشتر دوباره امتحان کن.`);
    const png = await renderChartPng(symbol, period, history);
    const caption = `📈 <b>${html(getSymbolName(symbol))} · ${html(symbol)}</b>\n<blockquote>بازه: <code>${html(period)}</code>\nتعداد نقاط: <code>${formatNumber(history.count, 0)}</code>\nمنبع: ArzPulse daily snapshots</blockquote>`;
    const ok = await sendPhotoBytes(message.chat.id, png, caption, token);
    if (ok) await editMessage(message.chat.id, waitId, `✅ <b>نمودار ${html(symbol)} ارسال شد.</b>`, token);
    else await editMessage(message.chat.id, waitId, '❌ <b>ارسال تصویر به تلگرام ناموفق بود.</b> دوباره تلاش کن.', token);
  } catch (error) {
    console.error('[chart] failed:', error.message);
    await editMessage(message.chat.id, waitId, `⚠️ <b>نمودار ساخته نشد.</b>\n<blockquote>${html(error.message)}</blockquote>`, token);
  }
}

async function commandChartAll(message, token) {
  const waitId = await sendMessage(message.chat.id, '📈 <b>در حال آماده‌سازی نمودارهای منتخب…</b>\n<blockquote>نمودارها به‌صورت گروهی ارسال می‌شوند تا تعداد درخواست‌های تلگرام کمتر شود.</blockquote>', token);
  if (!waitId) return;
  const symbols = ['BTC', 'ETH', 'USDT', 'NOT'];
  const settled = await Promise.all(symbols.map(async (symbol) => {
    try {
      const fetched = await fetchHistoryForSymbol(symbol, 2);
      const history = filterHistoryToPeriod(fetched, '24h');
      if (history.count < 5) throw new Error(`history points ${history.count}/5`);
      const bytes = await renderChartPng(symbol, '24h', history);
      return {
        symbol, bytes,
        caption: `📈 <b>${html(getSymbolName(symbol))} (${symbol})</b>\n<blockquote>بازه: <code>24h</code> · نقاط: <code>${formatNumber(history.count, 0)}</code></blockquote>`
      };
    } catch (error) {
      console.warn(`[chartall:${symbol}]`, error.message);
      return { symbol, error: error.message };
    }
  }));
  const ready = settled.filter((item) => item.bytes);
  const failures = settled.filter((item) => item.error);
  let sentCount = 0;
  const sentSymbols = [];
  if (ready.length >= 2) {
    try {
      await sendMediaGroupBytes(message.chat.id, ready, token);
      sentCount = ready.length;
      sentSymbols.push(...ready.map((item) => item.symbol));
    } catch (error) {
      console.error('[chartall:media-group] failed:', error.message);
      failures.push({ symbol: 'MEDIA_GROUP', error: 'گروه تصاویر به تلگرام نرسید؛ نمودارها را جداگانه با /chart SYMBOL 24h درخواست کن.' });
    }
  } else if (ready.length === 1) {
    if (await sendPhotoBytes(message.chat.id, ready[0].bytes, ready[0].caption, token)) { sentCount = 1; sentSymbols.push(ready[0].symbol); }
    else failures.push({ symbol: ready[0].symbol, error: 'Telegram image upload failed' });
  }
  const summary = [
    `✅ <b>نمودارهای ارسال‌شده: ${sentCount}/${symbols.length}</b>`,
    sentCount ? `<pre><code>${sentSymbols.join(' · ')}</code></pre>` : '',
    failures.length ? `<blockquote>موارد ناموفق:\n${html(failures.map((item) => `${item.symbol}: ${item.error}`).join('\n'))}</blockquote>` : ''
  ].filter(Boolean).join('\n');
  await editMessage(message.chat.id, waitId, summary, token);
}

async function handleCommand(message, command, env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = message.chat.id;
  const args = command.args.split(/\s+/).filter(Boolean);

  switch (command.name) {
    case 'start':
      await sendMessage(chatId, getWelcomeMessage(), token);
      return;
    case 'help':
      await sendMessage(chatId, getHelpMessage(), token);
      return;
    case 'settings': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ برای ذخیرهٔ تنظیمات، Binding موجود <code>SETTINGS_KV</code> لازم است.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, formatSettingsMessage(prefs, chatId), token, env, prefs);
      return;
    }
    case 'numbers': {
      const style = String(args[0] || '').toLowerCase();
      if (!['fa','en'].includes(style)) { await sendMessage(chatId, 'قالب عدد را انتخاب کن: <code>/numbers fa</code> یا <code>/numbers en</code>.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) { await sendMessage(chatId, '🔐 در گروه فقط مدیر چت می‌تواند قالب نمایش را تغییر دهد.', token); return; }
      try {
        const prefs = await saveChatSettings(env, chatId, { numberFormat: style });
        await sendChatMessage(chatId, `✅ قالب اعداد ذخیره شد: <b>${style === 'fa' ? 'فارسی · ۰۱۲۳۴۵۶۷۸۹' : 'English · 0123456789'}</b>
نمونه: <code>${style === 'fa' ? '۱۲۳٬۴۵۶٫۷۸' : '123,456.78'}</code>`, token, env, prefs);
      } catch (error) { await sendMessage(chatId, `❌ ذخیره تنظیمات انجام نشد: ${html(error.message)}`, token); }
      return;
    }
    case 'currency': {
      const currency = String(args[0] || '').toLowerCase();
      if (!['usd','irr','irt','dual'].includes(currency)) { await sendMessage(chatId, 'واحد را انتخاب کن: <code>/currency usd</code> · <code>/currency irr</code> · <code>/currency irt</code> · <code>/currency dual</code>.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) { await sendMessage(chatId, '🔐 در گروه فقط مدیر چت می‌تواند واحد نمایش را تغییر دهد.', token); return; }
      try {
        const prefs = await saveChatSettings(env, chatId, { currency });
        const labels = { usd:'دلار آمریکا', irr:'ریال', irt:'تومان', dual:'ترکیبی (دلار + ریال)' };
        await sendChatMessage(chatId, `✅ واحد نمایش این چت روی <b>${labels[currency]}</b> تنظیم شد.
برای مشاهدهٔ نتیجه <code>/prices</code> را بفرست.`, token, env, prefs);
      } catch (error) { await sendMessage(chatId, `❌ ذخیره تنظیمات انجام نشد: ${html(error.message)}`, token); }
      return;
    }
    case 'digest': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ برای گزارش زمان‌بندی‌شده، Binding موجود <code>SETTINGS_KV</code> لازم است.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) { await sendMessage(chatId, '🔐 تنظیم گزارش زمان‌بندی‌شده در گروه فقط با مدیر چت است.', token); return; }
      const current = await getChatSettings(env, chatId);
      const request = String(command.args || '').trim().toLowerCase();
      if (!request || request === 'status' || request === 'وضعیت') {
        const digest = current.digest || {};
        const body = digest.enabled
          ? `✅ گزارش خودکار فعال است.
فاصله: <b>${formatInterval(digest.intervalMinutes || 60)}</b>
بخش‌ها: <code>${(digest.markets || ['local','crypto','stocks','forex','macro']).join(' · ')}</code>
لغو: <code>/digest off</code>`
          : 'گزارش خودکار این چت غیرفعال است.\nبرای فعال‌سازی: <code>/digest 30m</code> یا <code>/digest 2h</code>.';
        await sendChatMessage(chatId, body, token, env, current);
        return;
      }
      if (['off','stop','خاموش','غیرفعال'].includes(request)) {
        const prefs = await saveChatSettings(env, chatId, { digest: { ...(current.digest || {}), enabled: false } });
        await sendChatMessage(chatId, '🛑 گزارش دوره‌ای این چت متوقف شد. تنظیم هشدارهای لحظه‌ای مستقل است.', token, env, prefs);
        return;
      }
      const rawInterval = request.replace(/^on\s+/, '').replace(/^every\s+/, '').split(/\s+/)[0];
      const intervalMinutes = parseIntervalMinutes(rawInterval);
      if (!intervalMinutes) {
        await sendMessage(chatId, 'فاصله باید مضربی از ۵ دقیقه و بین ۵ دقیقه تا ۲۴ ساعت باشد؛ نمونه: <code>/digest 15m</code>، <code>/digest 30m</code>، <code>/digest 2h</code>، <code>/digest 1d</code>.', token);
        return;
      }
      const digest = { ...(current.digest || {}), enabled: true, intervalMinutes, markets: current.digest?.markets || ['local','crypto','stocks','forex','macro'], lastSentAt: Date.now() };
      const prefs = await saveChatSettings(env, chatId, { digest });
      await sendChatMessage(chatId, `✅ گزارش دوره‌ای فعال شد.
هر <b>${formatInterval(intervalMinutes)}</b> یک نمای کلی از بخش‌های انتخابی برای همین چت ارسال می‌شود.
اولین گزارش پس از گذشت یک فاصلهٔ کامل ارسال خواهد شد.
تغییر بخش‌ها: <code>/digestmarket all</code> · توقف: <code>/digest off</code>`, token, env, prefs);
      return;
    }
    case 'digestmarket': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ Binding با نام <code>SETTINGS_KV</code> لازم است.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) { await sendMessage(chatId, '🔐 تغییر بخش‌های گزارش گروه فقط با مدیر چت است.', token); return; }
      const aliases = { all:['local','crypto','stocks','forex','macro'], local:['local'], crypto:['crypto'], coins:['crypto'], stocks:['stocks'], stock:['stocks'], forex:['forex'], fx:['forex'], macro:['macro'], global:['crypto','stocks','forex','macro'] };
      const requested = args.map((value) => value.toLowerCase());
      if (!requested.length || requested.some((value) => !aliases[value])) { await sendMessage(chatId, 'نمونه: <code>/digestmarket all</code> یا <code>/digestmarket crypto stocks forex</code>.', token); return; }
      const markets = [...new Set(requested.flatMap((value) => aliases[value]))];
      const current = await getChatSettings(env, chatId);
      const prefs = await saveChatSettings(env, chatId, { digest: { ...(current.digest || {}), markets } });
      await sendChatMessage(chatId, `✅ بخش‌های گزارش ذخیره شد: <code>${markets.join(' · ')}</code>.`, token, env, prefs);
      return;
    }
    case 'crypto':
    case 'coins': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ رمزارزها فعلاً در دسترس نیست.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateCryptoMessage(data, prefs), token, env, prefs);
      return;
    }
    case 'indices':
    case 'commodities': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ داده‌های بازار جهانی در دسترس نیستند.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateMacroCategoryMessage(data, command.name, prefs), token, env, prefs);
      return;
    }
    case 'macro':
    case 'market': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ داده‌های بازار در دسترس نیستند.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateMacroMessage(data, prefs), token, env, prefs);
      return;
    }
    case 'stocks':
    case 'equities':
    case 'stock': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ سهام در دسترس نیست.', token); return; }
      const symbol = String(args[0] || '').toUpperCase();
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateStocksMessage(data, STOCK_SYMBOLS.includes(symbol) ? symbol : '', prefs), token, env, prefs);
      return;
    }
    case 'forex':
    case 'fx': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ فارکس در دسترس نیست.', token); return; }
      const symbol = String(args[0] || '').toUpperCase().replace('/', '');
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateForexMessage(data, FOREX_SYMBOLS.includes(symbol) ? symbol : '', prefs), token, env, prefs);
      return;
    }
    case 'sentiment': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ احساسات بازار در دسترس نیست.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateSentimentMessage(data), token, env, prefs);
      return;
    }
    case 'alerts': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ ذخیره‌سازی هشدارها تنظیم نشده است؛ Binding با نام <code>SETTINGS_KV</code> لازم است.', token); return; }
      try {
        const preferences = await getAlertPreferences(env);
        const preference = preferences[String(chatId)];
        const channels = await getChannelSettings(env);
        await sendMessage(chatId, alertsHelpMessage(preference, channels.includes(String(chatId))), token);
      } catch (error) { await sendMessage(chatId, `❌ خواندن تنظیمات هشدار ناموفق بود.\n<blockquote>${html(error.message)}</blockquote>`, token); }
      return;
    }
    case 'alertson':
    case 'alertsoff': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ ذخیره‌سازی هشدارها تنظیم نشده است؛ Binding با نام <code>SETTINGS_KV</code> لازم است.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) {
        await sendMessage(chatId, '🔐 برای تغییر هشدارهای گروه، دستور را مدیر گروه اجرا کند.', token); return;
      }
      try {
        const preferences = await getAlertPreferences(env);
        const old = preferences[String(chatId)] || {};
        const enabled = command.name === 'alertson';
        preferences[String(chatId)] = { ...old, enabled, level: ['low', 'medium', 'high'].includes(old.level) ? old.level : 'medium', updatedAt: new Date().toISOString() };
        await saveAlertPreferences(env, preferences);
        await sendMessage(chatId, enabled
          ? '✅ <b>هشدارهای خودکار فعال شدند.</b>\n<blockquote>از این پس هشدارهای مهم قیمت، بازار، ترس‌وطمع، Funding و Open Interest در این چت ارسال می‌شوند. برای تنظیم حساسیت <code>/alertlevel</code> را بفرست.</blockquote>'
          : '🛑 <b>هشدارهای خودکار این چت غیرفعال شدند.</b>\n<blockquote>اگر این چت قبلاً گزارش ساعتی دریافت می‌کرد، آن گزارش مستقل از هشدارها باقی می‌ماند.</blockquote>', token);
      } catch (error) { await sendMessage(chatId, `❌ ذخیره تنظیمات هشدار ناموفق بود.\n<blockquote>${html(error.message)}</blockquote>`, token); }
      return;
    }
    case 'alertlevel': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ Binding با نام <code>SETTINGS_KV</code> لازم است.', token); return; }
      const level = String(args[0] || '').toLowerCase();
      if (!['low', 'medium', 'high'].includes(level)) {
        await sendMessage(chatId, 'برای تنظیم حساسیت یکی از این گزینه‌ها را بفرست: <code>/alertlevel low</code>، <code>/alertlevel medium</code> یا <code>/alertlevel high</code>.', token); return;
      }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) {
        await sendMessage(chatId, '🔐 برای تغییر حساسیت هشدارهای گروه، دستور را مدیر گروه اجرا کند.', token); return;
      }
      try {
        const preferences = await getAlertPreferences(env);
        preferences[String(chatId)] = { ...(preferences[String(chatId)] || {}), enabled: true, level, updatedAt: new Date().toISOString() };
        await saveAlertPreferences(env, preferences);
        const label = ({ low: 'همه هشدارها', medium: 'هشدارهای مهم و بحرانی', high: 'فقط هشدارهای بحرانی' })[level];
        await sendMessage(chatId, `✅ حساسیت هشدار تنظیم شد: <b>${label}</b>.\n<blockquote>هشدارها برای این چت فعال هستند. برای توقف از <code>/alertsoff</code> استفاده کن.</blockquote>`, token);
      } catch (error) { await sendMessage(chatId, `❌ ذخیره سطح هشدار ناموفق بود.\n<blockquote>${html(error.message)}</blockquote>`, token); }
      return;
    }
    case 'alertscope': {
      if (!env.SETTINGS_KV) { await sendMessage(chatId, '⚠️ Binding با نام <code>SETTINGS_KV</code> لازم است.', token); return; }
      if (message.chat.type !== 'private' && !await isChatAdmin(message, env)) { await sendMessage(chatId, '🔐 برای تغییر دامنهٔ هشدار گروه، مدیر گروه باید دستور را اجرا کند.', token); return; }
      const aliases = { all: ['local','crypto','stocks','forex','macro'], crypto: ['crypto'], local: ['local'], stocks: ['stocks'], stock: ['stocks'], forex: ['forex'], fx: ['forex'], macro: ['macro'] };
      const requested = args.map((value) => value.toLowerCase());
      if (!requested.length || requested.some((value) => !aliases[value])) { await sendMessage(chatId, 'دامنه را مشخص کن: <code>/alertscope all</code> یا یکی از <code>crypto</code>، <code>stocks</code>، <code>forex</code>، <code>macro</code>، <code>local</code>.', token); return; }
      const markets = [...new Set(requested.flatMap((value) => aliases[value]))];
      const preferences = await getAlertPreferences(env);
      const old = preferences[String(chatId)] || {};
      preferences[String(chatId)] = { ...old, enabled: old.enabled === true, level: ['low','medium','high'].includes(old.level) ? old.level : 'medium', markets, updatedAt: new Date().toISOString() };
      await saveAlertPreferences(env, preferences);
      const labels = { local:'بازار داخلی', crypto:'رمزارزها', stocks:'سهام آمریکا', forex:'فارکس', macro:'شاخص‌ها و کالاها' };
      await sendMessage(chatId, `✅ <b>دامنهٔ هشدار به‌روزرسانی شد.</b>\n<blockquote>${markets.map((value) => labels[value]).join(' · ')}\nبازگشت به همه: <code>/alertscope all</code></blockquote>`, token);
      return;
    }
    case 'chart':
      if (args.length < 2) { await sendMessage(chatId, getChartHelpMessage(), token); return; }
      await commandChart(message, args[0].toUpperCase(), args[1].toLowerCase(), token);
      return;
    case 'chartall':
      await commandChartAll(message, token);
      return;
    case 'id':
      await sendMessage(chatId,
        `🆔 <b>شناسه‌ها</b>\n<pre><code>Chat ID: ${html(chatId)}\nUser ID: ${html(message.from?.id ?? 'ناموجود')}\nChat type: ${html(message.chat.type || 'unknown')}</code></pre>\n<blockquote>برای فعال کردن فرمان‌های مدیریتی، User ID را به <code>BOT_ADMIN_IDS</code> اضافه کن.</blockquote>`, token);
      return;
    case 'setchannel': {
      if (message.chat.type === 'private') {
        await sendMessage(chatId, '⚠️ <b>این دستور را داخل گروه/کانال مقصد اجرا کن.</b>\n<blockquote>ربات باید مجوز ارسال پیام در مقصد را داشته باشد.</blockquote>', token);
        return;
      }
      if (!await isChatAdmin(message, env)) {
        await sendMessage(chatId, '🔐 <b>فقط مدیر چت می‌تواند مقصد ارسال خودکار را ثبت کند.</b>', token);
        return;
      }
      if (!env.SETTINGS_KV) {
        await sendMessage(chatId, '❌ <b>تنظیمات ذخیره‌سازی پیکربندی نشده است.</b>\n<blockquote>Binding با نام <code>SETTINGS_KV</code> را به Worker متصل کن.</blockquote>', token);
        return;
      }
      const channels = await getChannelSettings(env);
      const target = String(chatId);
      if (channels.includes(target)) {
        await sendMessage(chatId, 'ℹ️ این گروه/کانال از قبل در فهرست گزارش خودکار قرار دارد.', token);
        return;
      }
      if (channels.length >= MAX_CHANNELS) {
        await sendMessage(chatId, `⚠️ ظرفیت تنظیم‌شدهٔ ربات ${MAX_CHANNELS} مقصد است. ابتدا یک مقصد دیگر را با <code>/stopchannel</code> حذف کن.`, token);
        return;
      }
      try {
        await saveChannelSettings(env, [...channels, target]);
        await sendMessage(chatId, '✅ <b>مقصد ثبت شد.</b>\n<blockquote>گزارش قیمت‌ها طبق زمان‌بندی Worker به این چت ارسال خواهد شد. برای لغو از <code>/stopchannel</code> استفاده کن.</blockquote>', token);
      } catch (error) {
        await sendMessage(chatId, `❌ ذخیره تنظیمات ناموفق بود.\n<blockquote>${html(error.message)}</blockquote>`, token);
      }
      return;
    }
    case 'stopchannel': {
      if (message.chat.type === 'private') {
        await sendMessage(chatId, '⚠️ این دستور را داخل همان گروه/کانالی اجرا کن که می‌خواهی گزارش آن متوقف شود.', token);
        return;
      }
      if (!await isChatAdmin(message, env)) {
        await sendMessage(chatId, '🔐 <b>فقط مدیر چت می‌تواند مقصد را حذف کند.</b>', token);
        return;
      }
      try {
        const channels = await getChannelSettings(env);
        const next = channels.filter((id) => id !== String(chatId));
        if (next.length === channels.length) await sendMessage(chatId, 'ℹ️ این چت در فهرست گزارش خودکار نبود.', token);
        else {
          await saveChannelSettings(env, next);
          await sendMessage(chatId, '🛑 <b>گزارش خودکار این چت متوقف شد.</b>', token);
        }
      } catch (error) {
        await sendMessage(chatId, `❌ حذف مقصد ناموفق بود.\n<blockquote>${html(error.message)}</blockquote>`, token);
      }
      return;
    }
    case 'refresh':
    case 'trigger':
      await requestRefreshForUser(message, env);
      return;
    case 'status': {
      const data = await fetchLatestData();
      if (!data) {
        await sendMessage(chatId, '🚨 <b>دادهٔ بازار در دسترس نیست.</b>\n<blockquote>آدرس latest.json، انتشار GitHub Pages و گزارش GitHub Actions را بررسی کن.</blockquote>', token);
        return;
      }
      const prefs = await getChatSettings(env, chatId);
      const stale = isDataStale(data, env);
      const status = stale ? '🔴 قدیمی' : data.hasError ? '🟠 در دسترس با خطای جزئی' : '🟢 به‌روز';
      const staleAssets = [...Object.entries(data.prices || {}), ...Object.entries(data.market || {}), ...Object.entries(data.globalCrypto || {}), ...Object.entries(data.equities || {}), ...Object.entries(data.forex || {})].filter(([, item]) => item?.stale).map(([symbol]) => symbol);
      const body = [
        '🩺 <b>ArzPulse · وضعیت سیستم</b>',
        `<blockquote>وضعیت داده: <b>${status}</b>\nآخرین Snapshot: <code>${html(formatTime(data.timestamp))}</code>\nسن داده: <code>${html(ageText(data.timestamp))}</code>\nحد آستانهٔ کهنگی: <code>${formatNumber(currentStaleMinutes(env), 0)} دقیقه</code></blockquote>`,
        `<pre><code>Successful sources  ${formatNumber(data.successfulSources ?? '—', 0)}
Local sources       ${formatNumber(data.successfulLocalSources ?? '—', 0)}
Source errors       ${formatNumber(data.errorCount ?? data.errorDetails?.length ?? 0, 0)}
Stale assets        ${formatNumber(staleAssets.length, 0)}</code></pre>`,
        staleAssets.length ? `<blockquote>نمادهای قدیمی: <code>${html(staleAssets.join(', '))}</code></blockquote>` : '',
        data.hasError && data.errorDetails?.length ? `<blockquote>خطاهای آخرین جمع‌آوری:\n${html(data.errorDetails.slice(0, 5).join('\n'))}</blockquote>` : '',
        '<blockquote>ربات گزارش قیمت را ارائه می‌کند؛ زمان اجرای GitHub Actions را با صفحهٔ Actions بررسی کن.</blockquote>'
      ].filter(Boolean).join('\n\n');
      await sendChatMessage(chatId, body, token, env, prefs);
      return;
    }
    case 'prices':
    case 'price': {
      const data = await fetchLatestData();
      if (!data) {
        await sendMessage(chatId, '⚠️ <b>دریافت قیمت‌ها ناموفق بود.</b>\n<blockquote>آخرین داده از GitHub Pages دریافت نشد. کمی بعد دوباره تلاش کن.</blockquote>', token);
        return;
      }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generatePricesMessage(data, env, prefs), token, env, prefs);
      return;
    }
    case 'gold': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ طلا فعلاً در دسترس نیست.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      await sendChatMessage(chatId, generateGoldMessage(data, env, prefs), token, env, prefs);
      return;
    }
    case 'dollar': {
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, '⚠️ دادهٔ دلار فعلاً در دسترس نیست.', token); return; }
      const prefs = await getChatSettings(env, chatId);
      const price = data.usdtPrice || data.dollarPrice || data.prices?.USDT?.bestSell;
      await sendChatMessage(chatId, [
        '💵 <b>ArzPulse · Dollar Reference</b>',
        `<blockquote>مرجع دلار بر پایهٔ بازار USDT/IRR نوبیتکس است و لزوماً نرخ اسکناس بازار آزاد نیست.</blockquote>`,
        `<pre><code>USDT reference  ${formatLocalAmount(price, data, prefs)}
USDT / IRR      ${formatNumber(price,0,prefs.numberFormat)} ریال
USDT / USD      $1.00 approx.
24h change      ${formatPercent(data.dollarChange ?? data.prices?.USDT?.change)}
Updated     ${html(formatTime(data.timestamp))}</code></pre>`,
        isDataStale(data, env) ? '<blockquote>⚠️ Snapshot قدیمی است.</blockquote>' : ''
      ].filter(Boolean).join('\n\n'), token, env, prefs);
      return;
    }
    case 'btc': case 'eth': case 'usdt': case 'not': case 'bnb': case 'sol': case 'xrp': case 'ada': case 'doge': case 'trx': case 'link': case 'avax': case 'dot': case 'ltc': case 'bch': case 'shib': case 'uni': case 'near': case 'sui': case 'xlm': case 'etc': case 'atom': case 'apt': case 'fil': case 'arb': case 'op': case 'hbar': case 'inj': case 'aave': case 'pepe': {
      const symbol = command.name.toUpperCase();
      const data = await fetchLatestData();
      if (!data) { await sendMessage(chatId, `⚠️ دادهٔ ${symbol} در دسترس نیست.`, token); return; }
      const prefs = await getChatSettings(env, chatId);
      if (data.prices?.[symbol] && [data.prices[symbol].lastPrice, data.prices[symbol].bestBuy, data.prices[symbol].bestSell].some(positive)) {
        await sendChatMessage(chatId, generateSingleAssetMessage(data.prices[symbol], getSymbolName(symbol), symbol, env, data, prefs), token, env, prefs);
      } else {
        await sendChatMessage(chatId, generateGlobalCryptoSingleMessage(symbol, data, env, prefs), token, env, prefs);
      }
      return;
    }
    default:
      if (STOCK_SYMBOLS.includes(command.name.toUpperCase())) {
        const data = await fetchLatestData();
        const prefs = await getChatSettings(env, chatId);
        if (data) await sendChatMessage(chatId, generateStocksMessage(data, command.name.toUpperCase(), prefs), token, env, prefs);
        else await sendMessage(chatId, '⚠️ دادهٔ سهام در دسترس نیست.', token);
        return;
      }
      if (FOREX_SYMBOLS.includes(command.name.toUpperCase())) {
        const data = await fetchLatestData();
        const prefs = await getChatSettings(env, chatId);
        if (data) await sendChatMessage(chatId, generateForexMessage(data, command.name.toUpperCase(), prefs), token, env, prefs);
        else await sendMessage(chatId, '⚠️ دادهٔ فارکس در دسترس نیست.', token);
        return;
      }
      if (message.chat.type === 'private') {
        const lower = String(message.text || '').toLowerCase();
        if (lower.includes('سلام') || /\b(hi|hello|salam)\b/.test(lower)) await sendMessage(chatId, getWelcomeMessage(), token);
        else if (lower.includes('قیمت') || lower.includes('price')) await sendMessage(chatId, '🤔 برای دریافت قیمت‌ها <code>/prices</code> و برای راهنمای کامل <code>/help</code> را بفرست.', token);
        else await sendMessage(chatId, `❓ دستور <code>${html(message.text || '')}</code> شناخته نشد.\nراهنما: <code>/help</code>`, token);
      }
  }
}

async function handleUpdate(update, env) {
  const startedAt = Date.now();
  const message = update?.message || update?.channel_post;
  const updateId = Number.isInteger(update?.update_id) ? update.update_id : null;
  if (!message?.chat || !message?.text) {
    logBotEvent('warn', 'update_ignored', {
      updateId,
      updateType: update?.message ? 'message-without-text' : update?.channel_post ? 'channel-post-without-text' : 'unsupported',
      hasTelegramToken: Boolean(env.TELEGRAM_BOT_TOKEN)
    });
    return;
  }
  if (!env.TELEGRAM_BOT_TOKEN) {
    logBotEvent('error', 'update_rejected_missing_bot_token', { updateId, chatType: message.chat.type || 'unknown' });
    return;
  }

  const command = parseCommand(message.text);
  const context = {
    updateId,
    chatType: message.chat.type || 'unknown',
    command: command?.name || 'plain-text'
  };
  logBotEvent('info', 'update_received', context);

  if (command) {
    try {
      await handleCommand(message, command, env);
      logBotEvent('info', 'command_completed', { ...context, durationMs: Date.now() - startedAt });
    } catch (error) {
      logBotEvent('error', 'command_failed', {
        ...context,
        durationMs: Date.now() - startedAt,
        errorName: error?.name || 'Error',
        error: String(error?.message || error).slice(0, 300)
      });
      await sendMessage(message.chat.id, `⚠️ <b>فرمان اجرا نشد.</b>\n<blockquote>خطای داخلی ثبت شد. برای جزئیات، بخش Logs و مسیر <code>/diagnostics</code> در Cloudflare Worker را بررسی کن.</blockquote>`, env.TELEGRAM_BOT_TOKEN);
    }
    return;
  }

  if (message.chat.type === 'private') {
    const text = String(message.text || '').toLowerCase();
    if (text.includes('سلام') || /\b(hi|hello|salam)\b/.test(text)) {
      await sendMessage(message.chat.id, getWelcomeMessage(), env.TELEGRAM_BOT_TOKEN);
    } else if (text.includes('قیمت') || text.includes('price')) {
      await sendMessage(message.chat.id, '📊 برای دیدن بازار <code>/prices</code>، برای نمودار <code>/chart</code> و برای وضعیت سیستم <code>/status</code> را بفرست.', env.TELEGRAM_BOT_TOKEN);
    }
    logBotEvent('debug', 'plain_text_processed', { ...context, durationMs: Date.now() - startedAt });
  }
}

async function processScheduledDigests(env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.SETTINGS_KV) return { sent: 0, reason: 'configuration-missing' };
  const [settingsMap, data] = await Promise.all([getChatSettingsMap(env), fetchLatestData()]);
  if (!data) return { sent: 0, reason: 'snapshot-unavailable' };
  const now = Date.now();
  const due = Object.entries(settingsMap).filter(([chatId, prefs]) => /^-?\d+$/.test(chatId) && prefs?.digest?.enabled === true && Number(prefs.digest.intervalMinutes) >= 5 && Number(prefs.digest.intervalMinutes) <= 1440 && now - Number(prefs.digest.lastSentAt || 0) >= Number(prefs.digest.intervalMinutes) * 60000);
  if (!due.length) return { sent: 0, reason: 'not-due' };
  let sent = 0;
  for (const [chatId, rawPrefs] of due.slice(0, MAX_ALERT_RECIPIENTS)) {
    const prefs = normalizeDisplaySettings(rawPrefs);
    const selected = Array.isArray(prefs.digest.markets) ? prefs.digest.markets : ['local','crypto','stocks','forex','macro'];
    const message = generatePricesMessage(data, env, prefs, selected);
    try {
      const result = await sendChatMessage(chatId, message, env.TELEGRAM_BOT_TOKEN, env, prefs);
      if (!result) continue;
      settingsMap[chatId] = { ...rawPrefs, digest: { ...rawPrefs.digest, lastSentAt: now }, updatedAt: new Date().toISOString() };
      sent += 1;
    } catch (error) { console.error(`[digest] send failed for ${chatId}:`, error.message); }
  }
  if (sent) await env.SETTINGS_KV.put(CHAT_SETTINGS_KEY, JSON.stringify(Object.fromEntries(Object.entries(settingsMap).slice(-500))));
  console.log(`[digest] ${sent}/${due.length} scheduled report(s) sent.`);
  return { sent, due: due.length };
}

async function sendAutoUpdates(env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token || !env.SETTINGS_KV) {
    console.warn('[scheduled] Telegram token or SETTINGS_KV is not configured; automatic channel updates skipped.');
    return;
  }
  const [allChannels, settingsMap] = await Promise.all([getChannelSettings(env), getChatSettingsMap(env)]);
  const channels = allChannels.filter((chatId) => settingsMap[String(chatId)]?.digest?.enabled !== true);
  if (!channels.length) return;
  const data = await fetchLatestData();
  if (!data) {
    console.warn('[scheduled] price data unavailable; automatic channel update skipped.');
    return;
  }
  let success = 0;
  for (const chatId of channels) {
    try {
      const prefs = normalizeDisplaySettings(settingsMap[String(chatId)] || {});
      const message = generatePricesMessage(data, env, prefs);
      const delivered = await sendChatMessage(chatId, message, token, env, prefs);
      if (delivered) success += 1;
      else throw new Error('Telegram sendMessage returned no message id');
    } catch (error) {
      console.error(`[scheduled] channel ${chatId} send failed:`, error.message);
    }
  }
  console.log(`[scheduled] automatic reports sent to ${success}/${channels.length} configured destination(s).`);
}

function authorizedAdminRequest(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const header = request.headers.get('x-admin-secret') || '';
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return header === env.ADMIN_SECRET || bearer === env.ADMIN_SECRET;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}

function scheduledDispatcherEnabled(env) {
  return String(env.GITHUB_DISPATCH_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
}

function safeHealth(env) {
  const tokenConfigured = Boolean(env.TELEGRAM_BOT_TOKEN);
  const webhookSecretConfigured = Boolean(env.TELEGRAM_WEBHOOK_SECRET);
  const kvBound = Boolean(env.SETTINGS_KV);
  const githubTokenConfigured = Boolean(env.GITHUB_TOKEN);
  const githubDispatchEnabled = scheduledDispatcherEnabled(env);
  const adminSecretConfigured = Boolean(env.ADMIN_SECRET);
  const adminAllowlistConfigured = adminIdSet(env).size > 0;
  const readiness = !tokenConfigured ? 'down'
    : (!webhookSecretConfigured || !kvBound || !adminSecretConfigured || (!githubTokenConfigured && githubDispatchEnabled)) ? 'degraded'
      : 'ready';

  const warnings = [];
  if (!tokenConfigured) warnings.push('TELEGRAM_BOT_TOKEN is missing; Telegram API calls cannot work.');
  if (!webhookSecretConfigured) warnings.push('TELEGRAM_WEBHOOK_SECRET is missing; Telegram webhook requests are intentionally rejected with HTTP 503.');
  if (!kvBound) warnings.push('SETTINGS_KV is missing; per-chat settings, alerts, digest and channel configuration are unavailable.');
  if (!adminSecretConfigured) warnings.push('ADMIN_SECRET is missing; protected diagnostics and webhook setup endpoints cannot be used.');
  if (!githubTokenConfigured && githubDispatchEnabled) warnings.push('GITHUB_TOKEN is missing; the bot cannot dispatch market-data GitHub Actions.');
  if (!githubDispatchEnabled) warnings.push('Scheduled GitHub dispatch is disabled on this bot Worker; confirm that the dedicated market-updater Worker or GitHub Actions schedule is active.');
  if (!adminAllowlistConfigured) warnings.push('BOT_ADMIN_IDS is empty; user-ID-based admin commands such as /refresh are disabled.');

  return {
    status: 'ok',
    readiness,
    service: 'ArzPulse Telegram Bot',
    version: 'v8.2-dispatch-recovery',
    timestamp: new Date().toISOString(),
    botUsername: String(env.BOT_USERNAME || 'ExRateTrackerBot').replace(/^@/, ''),
    webhookPath: '/webhook',
    telegramTokenConfigured: tokenConfigured,
    telegramWebhookSecretConfigured: webhookSecretConfigured,
    githubTokenConfigured,
    githubScheduledDispatchEnabled: githubDispatchEnabled,
    settingsKvBound: kvBound,
    adminSecretConfigured,
    adminAllowlistConfigured,
    githubRepository: `${env.GITHUB_OWNER || 'mehrdadmb2'}/${env.GITHUB_REPO || 'ArzPulse'}`,
    warnings
  };
}

function expectedWebhookUrl(requestUrl, env) {
  const configured = String(env.TELEGRAM_WEBHOOK_URL || '').trim();
  const candidate = configured || new URL('/webhook', requestUrl).toString();
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'https:') throw new Error('TELEGRAM_WEBHOOK_URL must use HTTPS.');
  if (parsed.pathname !== '/webhook') throw new Error('TELEGRAM_WEBHOOK_URL path must be exactly /webhook.');
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

async function diagnosticDetails(env, requestUrl) {
  const health = safeHealth(env);
  health.githubDispatch = await readGitHubDispatchStatus(env);
  health.checks = {
    telegramToken: { configured: health.telegramTokenConfigured, status: health.telegramTokenConfigured ? 'configured' : 'missing' },
    webhookSecret: { configured: health.telegramWebhookSecretConfigured, status: health.telegramWebhookSecretConfigured ? 'configured' : 'missing' },
    settingsKv: { configured: health.settingsKvBound, status: health.settingsKvBound ? 'configured' : 'missing' },
    githubToken: { configured: health.githubTokenConfigured, status: health.githubTokenConfigured ? 'configured' : 'missing' },
    githubScheduledDispatch: { enabled: health.githubScheduledDispatchEnabled, status: health.githubScheduledDispatchEnabled ? 'enabled' : 'disabled' },
    adminSecret: { configured: health.adminSecretConfigured, status: health.adminSecretConfigured ? 'configured' : 'missing' },
    adminAllowlist: { configured: health.adminAllowlistConfigured, status: health.adminAllowlistConfigured ? 'configured' : 'missing' }
  };

  if (env.SETTINGS_KV) {
    try {
      const channels = await getChannelSettings(env);
      health.settingsKv = { readOk: true, configuredDestinations: channels.length };
      health.checks.settingsKv.status = 'ok';
    } catch (error) {
      health.settingsKv = { readOk: false, error: String(error.message || error).slice(0, 240) };
      health.checks.settingsKv.status = 'error';
    }
  } else {
    health.settingsKv = { readOk: false, error: 'SETTINGS_KV binding is missing' };
  }

  const latest = await fetchLatestData();
  health.marketData = latest ? {
    available: true,
    timestamp: latest.timestamp || null,
    age: ageText(latest.timestamp),
    stale: isDataStale(latest, env),
    hasError: Boolean(latest.hasError),
    errorCount: Number(latest.errorCount || latest.errorDetails?.length || 0)
  } : { available: false };
  health.checks.marketData = {
    status: !latest ? 'unavailable' : isDataStale(latest, env) ? 'stale' : 'ok',
    available: Boolean(latest)
  };

  if (env.TELEGRAM_BOT_TOKEN) {
    try {
      const [me, webhook] = await Promise.all([
        telegramApi('getMe', env.TELEGRAM_BOT_TOKEN, {}),
        telegramApi('getWebhookInfo', env.TELEGRAM_BOT_TOKEN, {})
      ]);
      const expected = expectedWebhookUrl(requestUrl, env);
      const actual = String(webhook?.url || '');
      const expectedUsername = String(env.BOT_USERNAME || 'ExRateTrackerBot').replace(/^@/, '').toLowerCase();
      const actualUsername = String(me?.username || '');
      health.telegramIdentity = {
        validToken: true,
        id: me?.id || null,
        username: actualUsername || null,
        expectedUsername,
        usernameMatchesExpected: !expectedUsername || actualUsername.toLowerCase() === expectedUsername
      };
      health.telegramWebhook = {
        configured: Boolean(actual),
        urlMatchesExpected: Boolean(actual) && actual.replace(/\/$/, '') === expected.replace(/\/$/, ''),
        expectedUrl: expected,
        pendingUpdateCount: Number(webhook?.pending_update_count || 0),
        lastErrorDate: webhook?.last_error_date ? new Date(webhook.last_error_date * 1000).toISOString() : null,
        lastErrorMessage: webhook?.last_error_message || null,
        allowedUpdates: webhook?.allowed_updates || [],
        maxConnections: webhook?.max_connections || null
      };
      health.checks.telegramApi = { status: 'ok', username: actualUsername || null };
      health.checks.telegramWebhook = {
        status: !actual ? 'not-registered' : health.telegramWebhook.urlMatchesExpected ? 'ok' : 'url-mismatch',
        configured: Boolean(actual),
        urlMatchesExpected: health.telegramWebhook.urlMatchesExpected
      };
      if (!webhook?.url) health.warnings.push('Telegram webhook is not registered. Run POST /webhook/setup with ADMIN_SECRET.');
      else if (!health.telegramWebhook.urlMatchesExpected) health.warnings.push('Telegram webhook URL does not match this Worker. Run POST /webhook/setup.');
      if (webhook?.last_error_message) health.warnings.push(`Telegram reports a recent webhook error: ${String(webhook.last_error_message).slice(0, 180)}`);
      if (!health.telegramIdentity.usernameMatchesExpected) health.warnings.push(`The configured bot token belongs to @${actualUsername}, not the expected @${expectedUsername}. Check TELEGRAM_BOT_TOKEN.`);
      if (!health.telegramWebhook.urlMatchesExpected || !health.telegramIdentity.usernameMatchesExpected || webhook?.last_error_message) health.readiness = 'degraded';
    } catch (error) {
      health.telegramIdentity = { validToken: false, error: String(error.message || error).slice(0, 240) };
      health.telegramWebhook = { configured: false, diagnosticError: String(error.message || error).slice(0, 240) };
      health.checks.telegramApi = { status: 'error', error: String(error.message || error).slice(0, 180) };
      health.checks.telegramWebhook = { status: 'unknown' };
      health.readiness = 'degraded';
    }
  } else {
    health.telegramIdentity = { validToken: false, error: 'TELEGRAM_BOT_TOKEN is missing' };
    health.telegramWebhook = { configured: false, error: 'TELEGRAM_BOT_TOKEN is missing' };
    health.checks.telegramApi = { status: 'missing-token' };
    health.checks.telegramWebhook = { status: 'blocked' };
  }
  return health;
}

async function registerTelegramWebhook(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is not configured in this Worker.');
  if (!env.TELEGRAM_WEBHOOK_SECRET) throw new Error('TELEGRAM_WEBHOOK_SECRET is missing. Add it as a Cloudflare Worker Secret before registering the webhook.');
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET);
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) throw new Error('TELEGRAM_WEBHOOK_SECRET must contain only A-Z, a-z, 0-9, underscore or hyphen and be at most 256 characters.');
  const url = expectedWebhookUrl(request.url, env);
  const result = await telegramApi('setWebhook', env.TELEGRAM_BOT_TOKEN, {
    url,
    secret_token: secret,
    allowed_updates: ['message', 'channel_post'],
    drop_pending_updates: false,
    max_connections: 40
  });
  const info = await telegramApi('getWebhookInfo', env.TELEGRAM_BOT_TOKEN, {});
  const matches = String(info?.url || '').replace(/\/$/, '') === url.replace(/\/$/, '');
  logBotEvent('info', 'telegram_webhook_registered', {
    url,
    telegramAccepted: Boolean(result),
    urlMatches: matches,
    pendingUpdateCount: Number(info?.pending_update_count || 0)
  });
  return {
    ok: Boolean(result) && matches,
    registered: Boolean(info?.url),
    url,
    urlMatches: matches,
    pendingUpdateCount: Number(info?.pending_update_count || 0),
    lastErrorMessage: info?.last_error_message || null
  };
}

async function handleAdminEndpoint(request, env, route) {
  if (!authorizedAdminRequest(request, env)) return jsonResponse({
    error: 'unauthorized',
    message: env.ADMIN_SECRET
      ? 'Send the configured ADMIN_SECRET using Authorization: Bearer <secret> or x-admin-secret.'
      : 'ADMIN_SECRET is not configured in this Worker.'
  }, env.ADMIN_SECRET ? 401 : 503);

  if (route === '/diagnostics') {
    if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET' } });
    return jsonResponse(await diagnosticDetails(env, request.url));
  }

  if (route === '/webhook/setup') {
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
    try {
      const result = await registerTelegramWebhook(request, env);
      return jsonResponse({ ...result, message: result.ok ? 'Telegram webhook successfully registered.' : 'Telegram accepted the request but the registered URL did not match.' }, result.ok ? 200 : 502);
    } catch (error) {
      logBotEvent('error', 'telegram_webhook_setup_failed', { error: String(error.message || error).slice(0, 240) });
      return jsonResponse({ ok: false, error: String(error.message || error).slice(0, 300) }, 502);
    }
  }

  if (route === '/send') {
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
    await sendAutoUpdates(env);
    return jsonResponse({ ok: true, message: 'Channel update pass completed. Check Worker logs for per-destination failures.' });
  }

  if (route === '/check' || route === '/trigger') {
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
    try {
      const lock = await requestRefreshLock(env);
      if (!lock.acquired) return jsonResponse({ ok: true, dispatched: false, reason: 'recent-refresh-lock', retryAfterSeconds: lock.remaining });
      await dispatchGitHubUpdate(env);
      return jsonResponse({ ok: true, dispatched: true, message: 'Workflow dispatch accepted; collection completes asynchronously.' });
    } catch (error) {
      logBotEvent('error', 'manual_workflow_dispatch_failed', { error: String(error.message || error).slice(0, 240) });
      return jsonResponse({ ok: false, error: String(error.message || error).slice(0, 300) }, 502);
    }
  }
  return jsonResponse({ error: 'not-found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/webhook') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
      if (!env.TELEGRAM_BOT_TOKEN) {
        logBotEvent('error', 'webhook_rejected_missing_bot_token');
        return new Response('Bot token is not configured', { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
      if (!env.TELEGRAM_WEBHOOK_SECRET) {
        logBotEvent('error', 'webhook_rejected_missing_secret');
        return new Response('Webhook secret is not configured. Add TELEGRAM_WEBHOOK_SECRET and run POST /webhook/setup.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
      const provided = request.headers.get('x-telegram-bot-api-secret-token') || '';
      if (provided !== env.TELEGRAM_WEBHOOK_SECRET) {
        logBotEvent('warn', 'webhook_rejected_bad_secret');
        return new Response('Unauthorized', { status: 401 });
      }
      const contentLength = Number(request.headers.get('content-length') || 0);
      if (contentLength > 1024 * 1024) return new Response('Payload Too Large', { status: 413 });
      let update;
      try { update = await request.json(); }
      catch {
        logBotEvent('warn', 'webhook_rejected_invalid_json');
        return new Response('Bad Request', { status: 400 });
      }
      if (!update || typeof update !== 'object' || !Number.isInteger(update.update_id)) {
        logBotEvent('warn', 'webhook_rejected_invalid_update');
        return new Response('Invalid Telegram update', { status: 400 });
      }

      // Telegram receives an immediate 200 response; processing continues under waitUntil,
      // preventing slow chart rendering or upstream requests from causing webhook retries.
      const updateId = update.update_id;
      const now = Date.now();
      for (const [id, at] of recentUpdateIds) if (now - at > 10 * 60 * 1000) recentUpdateIds.delete(id);
      if (recentUpdateIds.has(updateId)) {
        logBotEvent('debug', 'duplicate_update_ignored', { updateId });
        return new Response('OK', { status: 200 });
      }
      recentUpdateIds.set(updateId, now);
      while (recentUpdateIds.size > 512) recentUpdateIds.delete(recentUpdateIds.keys().next().value);
      logBotEvent('info', 'webhook_accepted', { updateId, updateType: update.message ? 'message' : update.channel_post ? 'channel_post' : 'other' });
      ctx.waitUntil(handleUpdate(update, env).catch((error) => {
        logBotEvent('error', 'webhook_background_failed', {
          updateId,
          errorName: error?.name || 'Error',
          error: String(error?.message || error).slice(0, 300)
        });
      }));
      return new Response('OK', { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    // The root is intentionally read-only. Opening the Worker URL must never
    // trigger a GitHub workflow or mutate KV; use the protected POST /trigger endpoint.
    if (url.pathname === '/' || url.pathname === '/health' || url.pathname === '/ready' || url.pathname === '/test') {
      return jsonResponse({
        ...safeHealth(env),
        githubDispatch: await readGitHubDispatchStatus(env),
        message: 'ArzPulse Telegram Worker is online. Telegram updates are received at POST /webhook.',
        endpoints: {
          webhook: 'POST /webhook',
          health: 'GET /health',
          diagnostics: 'GET /diagnostics (ADMIN_SECRET required)',
          webhookSetup: 'POST /webhook/setup (ADMIN_SECRET required)',
          manualRefresh: 'POST /trigger (ADMIN_SECRET required)'
        }
      });
    }

    if (url.pathname === '/diagnostics' || url.pathname === '/check' || url.pathname === '/send' || url.pathname === '/trigger' || url.pathname === '/webhook/setup') {
      return handleAdminEndpoint(request, env, url.pathname);
    }
    return jsonResponse({ error: 'not-found', service: 'ArzPulse Telegram Bot', path: url.pathname }, 404);
  },

  async scheduled(event, env, ctx) {
    const cron = String(event?.cron || 'unknown');
    const scheduledAt = new Date(event?.scheduledTime || Date.now()).toISOString();

    // Keep alert/digest work independent from the GitHub dispatch result.
    if (cron === '*/5 * * * *') {
      const backgroundTasks = Promise.allSettled([
        processAutomaticAlerts(env).catch((error) => {
          logBotEvent('error', 'scheduled_automatic_alerts_failed', { error: String(error?.message || error).slice(0, 220) });
        }),
        processScheduledDigests(env).catch((error) => {
          logBotEvent('error', 'scheduled_digests_failed', { error: String(error?.message || error).slice(0, 220) });
        })
      ]);
      ctx.waitUntil(backgroundTasks);

      if (!scheduledDispatcherEnabled(env)) {
        logBotEvent('warn', 'scheduled_github_dispatch_skipped', { cron, scheduledAt, reason: 'GITHUB_DISPATCH_ENABLED=false' });
        return;
      }

      const startedAt = Date.now();
      try {
        const result = await dispatchGitHubUpdate(env, 'cloudflare-cron');
        const status = {
          ...result,
          status: 'accepted',
          cron,
          scheduledAt,
          at: new Date().toISOString(),
          durationMs: Date.now() - startedAt
        };
        await saveGitHubDispatchStatus(env, status);
        logBotEvent('info', 'scheduled_github_dispatch_accepted', status);
      } catch (error) {
        const status = {
          status: 'failed',
          accepted: false,
          at: new Date().toISOString(),
          cron,
          scheduledAt,
          repository: `${env.GITHUB_OWNER || 'mehrdadmb2'}/${env.GITHUB_REPO || 'ArzPulse'}`,
          workflow: env.GITHUB_WORKFLOW || 'update-prices.yml',
          error: String(error?.message || error).slice(0, 260),
          httpStatus: Number(error?.httpStatus || 0) || null,
          durationMs: Date.now() - startedAt
        };
        await saveGitHubDispatchStatus(env, status);
        logBotEvent('error', 'scheduled_github_dispatch_failed', status);
        // Do not swallow this: Cloudflare Cron Events must show a failed invocation
        // when GitHub did not accept the workflow after all retry attempts.
        throw error;
      }
      return;
    }

    // Keep the already configured hourly Telegram channel digest unchanged.
    ctx.waitUntil(sendAutoUpdates(env).catch((error) => {
      logBotEvent('error', 'scheduled_channel_report_failed', { cron, error: String(error?.message || error).slice(0, 220) });
    }));
  }
};

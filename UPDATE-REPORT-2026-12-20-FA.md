# گزارش تغییرات ArzPulse — ۲۰ دسامبر ۲۰۲۶

## مشکل‌یابی

- Cron پنج‌دقیقه‌ای روی Worker اصلی `arzpulse-bot` در Cloudflare وجود داشت، اما آخرین Deployment قابل مشاهدهٔ آن قدیمی بود.
- Workers Logs در Deployment فعلی خاموش بود.
- درخواست GitHub در نسخهٔ قبلی Worker فقط یک بار ارسال می‌شد.
- خطای Dispatch در مسیر Cron گرفته می‌شد و وضعیت واقعی Cron را مخفی می‌کرد.
- Workflow پشتیبان GitHub فقط هر ۱۵ دقیقه اجرا می‌شد.

## تغییرات اعمال‌شده

### زمان‌بندی و پایداری
- `telegram-bot/index.js`: حداکثر چهار تلاش برای GitHub `workflow_dispatch`، timeout کنترل‌شده، backoff، تشخیص خطاهای موقت و خطاهای مجوزی.
- نتیجهٔ Dispatch با زمان، تعداد تلاش، HTTP status و پیام خطا در KV موجود ذخیره می‌شود.
- `/health` آخرین نتیجهٔ Dispatch را بدون نمایش Secretها برمی‌گرداند.
- خطای نهایی از `scheduled()` عبور می‌کند تا Cron Events شکست واقعی را ثبت کند.
- `.github/workflows/update-prices.yml`: مسیر پشتیبان پنج‌دقیقه‌ای در دقیقه‌های ۲، ۷، ۱۲ و ...؛ بررسی اجرای `workflow_dispatch` اخیر و تازگی Snapshot برای جلوگیری از اجرای تکراری.
- `worker/index.js`: همان الگوی retry برای Dispatcher مستقل و اختیاری.
- `keep_vars = true` و Observability Logs در Wrangler فعال شده‌اند.
- شناسهٔ KV موجود Worker اصلی حفظ شده است؛ Namespace جدید ساخته نمی‌شود.

### رابط کاربری
- بهبود انیمیشن ورود بخش‌ها هنگام اسکرول.
- افکت sheen و hover نرم‌تر روی کارت‌های بازار.
- بهبود تعامل دکمه‌ها، ticker و عناصر Galaxy.
- کاهش بار Canvas در تب‌های مخفی و غیرفعال‌کردن موشن برای `prefers-reduced-motion`.
- Cache-busting فایل‌های اصلی UI به نسخهٔ ۱۵ ارتقا یافت.

### بستهٔ بدون داده
- Snapshotهای قیمت و تاریخچهٔ تولیدشده حذف شده‌اند.
- فقط فایل‌های راهنمای `docs/data/README.md` و `docs/data/history/README.md` باقی مانده‌اند تا Workflow بتواند مسیرها را دوباره ایجاد کند.
- فایل ZIP هیچ Token/Secret، `.env` یا `.dev.vars` ندارد؛ فایل‌های Wrangler موردنیاز پروژه داخل بسته قرار دارند.

## اعتبارسنجی محلی

- `node --check telegram-bot/index.js` — موفق
- `node --check worker/index.js` — موفق
- `node --check docs/assets/app.js` — موفق
- `node --test telegram-bot/tests/smoke.test.mjs` — ۲۹ تست موفق، صفر شکست
- اعتبارسنجی TOML برای هر سه فایل Wrangler — موفق
- اعتبارسنجی YAML و `bash -n` اسکریپت‌های Workflow — موفق
- بررسی ساختار CSS — تعداد آکولادهای باز و بسته برابر
- اسکن Secretهای متداول — موردی پیدا نشد

## نکتهٔ Deploy

این بسته سورس را آماده می‌کند، اما Worker را روی حساب Cloudflare Deploy نمی‌کند. Deploy نهایی را از پوشهٔ `telegram-bot` با راهنمای `UPGRADE-2026-12-20-FA.md` انجام بده و بعد `/health`، `wrangler tail` و اجرای واقعی GitHub Actions را بررسی کن.

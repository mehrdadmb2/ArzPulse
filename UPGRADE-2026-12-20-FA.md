# گزارش بررسی و راهنمای Deploy به‌روزرسانی ArzPulse — ۲۰ دسامبر ۲۰۲۶

## نتیجهٔ بررسی زنده

این اصلاح فقط بر اساس ZIP پیوست‌شده، سورس فعلی GitHub و وضعیت قابل مشاهدهٔ Cloudflare انجام شده است:

- Worker زنده با نام `arzpulse-bot` وجود دارد و Cron پنج‌دقیقه‌ای `*/5 * * * *` روی آن ثبت شده است.
- آخرین Deployment قابل مشاهدهٔ Worker در Cloudflare در **۹ نوامبر ۲۰۲۶** ساخته شده بود؛ بنابراین کد مستقر از سورس فعلی عقب بوده است.
- در وضعیت قبلی Cloudflare، Workers Logs غیرفعال بود؛ در نتیجه علت شکست درخواست‌های زمان‌بندی‌شده قابل مشاهده نبود.
- Workflow قبلی GitHub در ZIP پیوست‌شده فقط Cron پشتیبان `*/15` داشت.
- اجراهای اخیر GitHub عمدتاً `schedule` بودند و `workflow_dispatch` (مسیر فراخوانی از Worker) به‌ندرت دیده می‌شد.
- کد قبلی Worker درخواست GitHub را فقط یک بار ارسال می‌کرد و خطای آن را در `catch` می‌گرفت؛ در نتیجه ممکن بود Cron در Cloudflare موفق به نظر برسد، حتی اگر GitHub درخواست را نپذیرفته بود.

## معماری جدید

1. `arzpulse-bot` مسیر اصلی است و هر پنج دقیقه `update-prices.yml` را با `workflow_dispatch` فراخوانی می‌کند.
2. ارسال درخواست به GitHub تا ۴ بار با backoff انجام می‌شود؛ خطاهای مجوزی 401/403/404 بی‌جهت تکرار نمی‌شوند.
3. خطای نهایی از `scheduled()` عبور می‌کند تا در Cron Events به‌عنوان شکست واقعی دیده شود.
4. نتیجهٔ آخرین Dispatch در KV موجود ذخیره و در `/health` نمایش داده می‌شود.
5. GitHub نیز یک مسیر پشتیبان مستقل هر پنج دقیقه دارد که دو دقیقه بعد از Cron کلادفلر اجرا می‌شود. اگر Dispatch اخیر Worker در صف، در حال اجرا یا موفق باشد، مسیر پشتیبان از اجرای تکراری صرف‌نظر می‌کند.
6. Workers Logs در Wrangler فعال شده‌اند تا بتوانی درخواست‌های پذیرفته‌شده، retryها و خطاها را مشاهده کنی.

**توجه:** پاسخ HTTP 204 از GitHub فقط به معنی پذیرفته‌شدن Dispatch است؛ موفقیت نهایی جمع‌آوری قیمت و Push شدن داده باید در GitHub Actions و Timestamp فایل `docs/data/latest.json` تأیید شود.

---

# راهنمای Deploy و عیب‌یابی ArzPulse Worker با Wrangler

این راهنما برای Worker اصلی ربات و زمان‌بند بازار با نام `arzpulse-bot` است. این همان Worker فعال متصل به دامنهٔ `arzpulse-bot.game-developer-mb.workers.dev` است.

## نکتهٔ حیاتی: فقط همین Worker را برای مسیر اصلی Deploy کن

پوشهٔ `telegram-bot/` کد Worker اصلی را دارد. پوشهٔ `worker/` یک زمان‌بند مستقل و اختیاری است. هر دو را هم‌زمان برای یک Workflow فعال نکن؛ وگرنه در هر پنج دقیقه دو درخواست ایجاد می‌شود.

## چه چیزهایی در این نسخه اصلاح شده؟

- ارسال `workflow_dispatch` به GitHub تا ۴ بار تلاش می‌شود؛ خطاهای موقت شبکه، timeout، HTTP 408/425/429 و 5xx دوباره امتحان می‌شوند.
- برای 401/404/403 مجوزی، تلاش بی‌فایده تکرار نمی‌شود و پیام خطای مشخص ثبت می‌شود.
- Cron پنج‌دقیقه‌ای تا پایان پاسخ GitHub منتظر می‌ماند؛ خطای Dispatch دیگر بلعیده نمی‌شود و در Cron Events به‌عنوان خطا دیده خواهد شد.
- آخرین نتیجهٔ Dispatch در KV ذخیره و در `/health` نمایش داده می‌شود.
- Workers Logs در Wrangler فعال شده‌اند؛ پیش از این در نسخهٔ مستقر Logs غیرفعال بود.
- مقدار KV موجود حساب Cloudflare در `wrangler.toml` قرار داده شده است تا تنظیمات کانال‌ها و کاربران قبلی حفظ شوند.
- متغیرهای Dashboard که در فایل محلی نیستند با `keep_vars = true` حفظ می‌شوند.

## ۱. پشتیبان‌گیری و استخراج

قبل از Deploy از پوشهٔ فعلی Worker و مقادیر Secretها/Variables در Cloudflare پشتیبان بگیر. ZIP را استخراج کن و PowerShell را در پوشهٔ `telegram-bot` باز کن:

```powershell
cd "C:\PATH\TO\ArzPulse\telegram-bot"
node --version
npx wrangler@latest --version
```

## ۲. بررسی فایل `wrangler.toml`

این فایل از قبل برای Worker فعلی تنظیم شده است:

- نام Worker: `arzpulse-bot`
- KV binding: `SETTINGS_KV`
- شناسهٔ KV موجود: `03fd7abd451940dcb22f0f0700765e1c`
- Cronها: هر ۵ دقیقه برای بازار و هر ساعت برای گزارش کانال‌ها
- Logs: فعال
- `keep_vars = true`: حفظ متغیرهای اضافه‌ای که در Dashboard تعریف شده‌اند.

**KV جدید نساز و شناسهٔ KV را عوض نکن.** این Namespace همان منبع تنظیمات قبلی ربات است.

## ۳. بررسی و Deploy

```powershell
npm run check
npm test
npx wrangler@latest whoami
npx wrangler@latest deploy --config .\wrangler.toml --keep-vars
```

Deploy را از پوشهٔ `telegram-bot` اجرا کن. نام Worker نباید تغییر کند. دستور بالا همان Worker فعلی را به‌روزرسانی می‌کند، نه یک Worker جدید.

## ۴. بررسی Secretها

ابتدا فقط نام Secretها را ببین:

```powershell
npx wrangler@latest secret list --config .\wrangler.toml
```

این Secretها باید روی Worker اصلی موجود باشند:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `ADMIN_SECRET`
- `GITHUB_TOKEN`

اگر `GITHUB_TOKEN` وجود ندارد یا منقضی شده، یک Fine-grained Personal Access Token بساز که فقط به ریپازیتوری `mehrdadmb2/ArzPulse` دسترسی داشته باشد و مجوز **Actions: write** داشته باشد؛ همین مجوز برای API فراخوانی Workflow کافی است.

ثبت یا جایگزینی Secret:

```powershell
npx wrangler@latest secret put GITHUB_TOKEN --config .\wrangler.toml
```

مقدار توکن را فقط در ورودی تعاملی Wrangler وارد کن؛ آن را داخل TOML، کد، ZIP یا GitHub commit نگذار. همین قاعده برای سه Secret دیگر هم برقرار است. اگر Secretهای قبلی سالم‌اند، لازم نیست دوباره ثبت شوند.

## ۵. بررسی متغیرهای Worker

مقادیر اصلی باید این‌ها باشند:

```text
GITHUB_OWNER=mehrdadmb2
GITHUB_REPO=ArzPulse
GITHUB_WORKFLOW=update-prices.yml
GITHUB_REF=main
GITHUB_DISPATCH_ENABLED=true
```

`BOT_ADMIN_IDS` اگر در Dashboard ثبت شده، با `keep_vars = true` حفظ می‌شود. آن را پاک یا خالی نکن.

## ۶. آزمایش بعد از Deploy

```powershell
$health = Invoke-RestMethod -Uri "https://arzpulse-bot.game-developer-mb.workers.dev/health"
$health | ConvertTo-Json -Depth 10
```

در خروجی باید موارد زیر را ببینی:

- `githubTokenConfigured: true`
- `githubScheduledDispatchEnabled: true`
- `settingsKvBound: true`
- پس از اولین Cron، `githubDispatch.status` باید `accepted` باشد.
- `githubDispatch.httpStatus` باید `204` باشد.
- `githubDispatch.attempts` تعداد تلاش‌ها را نشان می‌دهد.

اگر `githubDispatch` هنوز `null` است، تا اجرای Cron بعدی (حداکثر حدود ۵ دقیقه) صبر کن و دوباره بررسی کن.

## ۷. مشاهدهٔ لاگ زنده

```powershell
npx wrangler@latest tail arzpulse-bot --format pretty
```

رویدادهای مهم:

- `scheduled_github_dispatch_accepted`: GitHub درخواست را پذیرفته است.
- `github_workflow_dispatch_retry`: درخواست به دلیل خطای موقت دوباره ارسال شده است.
- `scheduled_github_dispatch_failed`: پس از تلاش‌های مجدد هم Dispatch ناموفق بوده است.
- `githubTokenConfigured=false`: Secret در Worker موجود نیست.
- خطای 403: مجوز Actions: write یا دسترسی Token را بررسی کن.
- خطای 404: نام فایل Workflow، نام ریپو یا Branch اشتباه است.

## ۸. آزمایش دستی امن

این Endpoint فقط POST است و `ADMIN_SECRET` می‌خواهد:

```powershell
$adminSecret = Read-Host "ADMIN_SECRET"
$headers = @{ Authorization = "Bearer $adminSecret" }
Invoke-RestMethod -Method Post `
  -Uri "https://arzpulse-bot.game-developer-mb.workers.dev/trigger" `
  -Headers $headers
```

پاسخ `dispatched=true` فقط به معنی پذیرفته‌شدن درخواست توسط GitHub است؛ تکمیل موفق جمع‌آوری قیمت‌ها را باید در GitHub Actions و تغییر Timestamp فایل `docs/data/latest.json` تأیید کنی.

## ۹. بررسی GitHub Actions

در ریپازیتوری `mehrdadmb2/ArzPulse` وارد Actions شو و Workflow با نام `Update Market Data` را باز کن:

- اجرای Worker باید با Event برابر `workflow_dispatch` دیده شود.
- مسیر پشتیبان GitHub هر ۵ دقیقه و با فاصلهٔ ۲ دقیقه از Cron کلادفلر اجرا می‌شود (دقیقه‌های ۲، ۷، ۱۲، ...).
- اگر در ۶ دقیقهٔ اخیر یک `workflow_dispatch` معتبر در صف/حال اجرا/موفق بوده باشد، اجرای پشتیبان از جمع‌آوری تکراری صرف‌نظر می‌کند.
- اگر Worker Dispatch نکند، Workflow پشتیبان از طریق GitHub API اجرا می‌شود.
- گروه `concurrency` مانع نوشتن هم‌زمان دو Workflow روی `main` می‌شود.

برای Worker، توکن `GITHUB_TOKEN` باید Fine-grained PAT با مجوز Actions: write باشد. داخل GitHub Actions، `github.token` با `actions: read` و `contents: write` برای بررسی اجراها و Push داده استفاده می‌شود.

## ۱۰. اگر هنوز قیمت‌ها به‌روز نشدند

1. `/health` را بررسی کن؛ `githubTokenConfigured` و `githubScheduledDispatchEnabled` باید `true` باشند.
2. `wrangler tail` را باز نگه دار و یک چرخهٔ پنج‌دقیقه‌ای را مشاهده کن.
3. اگر خطای 401/403 دیدی، Token را تعویض و مجوز Actions: write را بررسی کن.
4. اگر Dispatch با HTTP 204 پذیرفته شد ولی Action اجرا نشد، وضعیت Workflow و محدودیت‌های GitHub Actions را بررسی کن.
5. اگر Action اجرا شد ولی Push نشد، لاگ مرحلهٔ `git push` و گروه `concurrency` را بررسی کن.

**محدودیت مهم:** هیچ زمان‌بند ابری نمی‌تواند تضمین کند که بازار، API منبع قیمت یا Runner گیت‌هاب دقیقاً در همان ثانیه پاسخ می‌دهد. این معماری دو مسیر مستقل دارد: Cron کلادفلر و Cron پشتیبان GitHub؛ اما اجرای موفق باید با Timestamp داده و نتیجهٔ Workflow تأیید شود.

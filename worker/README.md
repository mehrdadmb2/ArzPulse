# ArzPulse optional standalone market updater Worker

This folder contains an **optional standalone dispatcher** for `update-prices.yml`. It is not the currently deployed Telegram bot Worker.

## Current recommended deployment

The existing `arzpulse-bot` Worker in `telegram-bot/` already has the five-minute Cron Trigger and is the primary dispatcher. Keep:

```text
GITHUB_DISPATCH_ENABLED=true
```

on `arzpulse-bot`, and do not deploy this standalone Worker at the same time. Both dispatchers would trigger duplicate GitHub Actions runs.

## If you intentionally switch to this standalone Worker

1. Deploy this folder as `arzpulse-market-updater`.
2. Configure `GITHUB_TOKEN` with Actions: write access to `mehrdadmb2/ArzPulse`.
3. Configure `ADMIN_SECRET` if you need protected manual `POST /trigger`.
4. Only after verifying this Worker, set `GITHUB_DISPATCH_ENABLED=false` on `arzpulse-bot` and redeploy the Telegram Worker.

PowerShell:

```powershell
cd .\worker
npx wrangler@latest login
npx wrangler@latest secret put GITHUB_TOKEN --config .\wrangler.toml
npx wrangler@latest secret put ADMIN_SECRET --config .\wrangler.toml
npx wrangler@latest deploy --config .\wrangler.toml --keep-vars
npx wrangler@latest tail arzpulse-market-updater --format pretty
```

Check `GET /health`. For manual dispatch, use `POST /trigger` with `Authorization: Bearer <ADMIN_SECRET>`.

Never upload `telegram-bot/index.js` to this standalone Worker.

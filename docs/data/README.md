# Market data is generated automatically

This folder is intentionally shipped without generated price data in the source ZIP.

After the repository is updated, the `Update Market Data` GitHub Actions workflow recreates:
- `latest.json`
- `meta.json`
- `history/index.json`
- daily snapshots under `history/`

Before replacing an existing repository, back up this folder if you want to preserve historical charts. If the site temporarily shows no prices after deployment, run `Update Market Data` manually from GitHub Actions once and wait for the workflow to finish successfully.

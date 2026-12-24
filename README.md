# Pickwell product finder

- `site/` is the website. Without `site/data/products.json` it shows sample products.
- `sync.mjs` fetches real products from CJ Dropshipping into that file. Edit the search words in `NICHES` to change what it finds.
- `.github/workflows/update.yml` runs the fetch daily and publishes `site/` to GitHub Pages.

## Set up
1. In the repository: Settings, Pages, Source: **GitHub Actions**.
2. Settings, Secrets and variables, Actions, **New repository secret**. Name it `CJ_API_KEY` and paste the key from CJ. Never put the key in a file.
3. Actions, **Update products and publish**, Run workflow.

A run uses roughly 6,000 of CJ's 50,000 free daily points. CJ suspends API access after 30 days without an order; reactivate it on the API page in My CJ.

Test: `node test/run.mjs`

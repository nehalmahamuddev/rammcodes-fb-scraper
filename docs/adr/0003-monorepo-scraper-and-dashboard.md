# Monorepo for Python Scraper and Next.js Dashboard

We placed the Next.js dashboard in `dashboard/` inside the existing repository alongside the root Python scraper rather than creating a separate repository. GitHub Actions runs the Playwright scraper from the repo root every 30 minutes while Vercel builds and deploys from `dashboard/`, keeping shared documentation, schemas, and workflows together in one repository.

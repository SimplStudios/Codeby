# Codeby by SimplStudios

A community HTML hub by **SimplStudios** ([simplstudios.vercel.app](https://simplstudios.vercel.app)) where creators can upload, preview, inspect, remix, and share HTML, CSS, and JavaScript creations.

- **Frontend (Cloudflare Pages):** `https://codeby.pages.dev`
- **API Worker (Cloudflare Workers):** `https://codeby.simplstudios.workers.dev`
- **Contact:** `simplstudios@protonmail.com`

## Local Development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` and configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and `ADMIN_PASSWORD` as needed.

## Cloudflare Deployment

- **Pages (Frontend):** Run `npm run build` and deploy `dist/`. Requests from `codeby.pages.dev` route automatically to `https://codeby.simplstudios.workers.dev`.
- **Worker (Backend):** Deploy `worker.js` to `codeby.simplstudios.workers.dev` and configure `TURSO_AUTH_TOKEN` and `ADMIN_PASSWORD` (either in Worker **Settings -> Variables and Secrets** or the placeholders at the top of `worker.js`).

---

© 2026 **SimplStudios**. All rights reserved.

# boring-signal-admin

Web-based admin for [Boring Signal](https://github.com/boringcode-dev/boring-signal) — a Cloudflare-native feed reader for engineering and research signals.

## Status

**Proposal stage.** The architecture and stack proposal lives in [`docs/admin-app-proposal.md`](docs/admin-app-proposal.md).

## Goals

- Same infrastructure as Boring Signal: Cloudflare free tier
- Tiny bundle size, lightning fast
- Passwordless auth: magic link via email, no registration
- Seeded admin account with full access

## Stack (proposed)

- **Platform**: Cloudflare Pages + Pages Functions + D1
- **Frontend**: React Router (framework mode) + Vite + TypeScript
- **Auth**: Better Auth (magic link) — no registration
- **Email**: Resend (free tier) or Cloudflare Email Workers
- **UI**: Tailwind CSS + shadcn/ui + TanStack Query/Table

See [`docs/admin-app-proposal.md`](docs/admin-app-proposal.md) for the full proposal, alternatives considered, and trade-offs.

## License

MIT © 2026 boringcode-dev

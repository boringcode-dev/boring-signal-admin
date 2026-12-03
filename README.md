# boring-signal-admin

Web-based admin for [Boring Signal](https://github.com/boringcode-dev/boring-signal) — a Cloudflare-native feed reader for engineering and research signals.

## Status

**Proposal stage.** The architecture and stack proposal lives in [`docs/PROPOSAL.md`](docs/PROPOSAL.md).

## Goals

- Same infrastructure as Boring Signal: Cloudflare free tier
- Tiny bundle size, lightning fast
- Passwordless auth: magic link via email, no registration
- Seeded admin account with full access

## Stack (proposed)

- **Platform**: Cloudflare Pages + Pages Functions + D1
- **Frontend**: React Router (framework mode) + Vite + TypeScript
- **Auth**: Better Auth (magic link) — no registration
- **Email**: Cloudflare Email Sending (free tier)
- **UI**: Tailwind CSS + shadcn/ui + TanStack Query/Table

See [`docs/PROPOSAL.md`](docs/PROPOSAL.md) for the full proposal, alternatives considered, and trade-offs.

## License

MIT © 2026 boringcode-dev

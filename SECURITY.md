# Security Policy

## Reporting a Vulnerability

We take security seriously. If you discover a security vulnerability in boring-signal-admin, please report it responsibly by emailing [hi@boringcode.dev](mailto:hi@boringcode.dev) instead of using the public issue tracker.

When reporting a security issue, please include:

- a description of the vulnerability
- steps to reproduce the issue (if applicable)
- the affected deployment or version
- any potential impact or proof of concept

We will acknowledge your report within 48 hours and work with you to understand and resolve the issue promptly.

## Security Considerations for Deployment

### Cloudflare account and API tokens

- use a least-privilege Cloudflare API token for deployments
- restrict token scope to the Worker, D1 databases, and queue this project needs
- rotate credentials if they are exposed or no longer needed

### Auth and secrets

- email sending uses the Cloudflare Email Sending binding (no API key); any future provider keys go in Cloudflare secrets or `.dev.vars`, never in source control
- magic-link recipients must be verified destination addresses in the Cloudflare dashboard before their first login
- magic links must be single-use and short-lived; see the auth design in [`docs/PROPOSAL.md`](docs/PROPOSAL.md)
- the admin UI and API must not be reachable without a valid session; no registration flow exists — access is granted only to seeded users

### Public exposure

- rate-limit magic-link sending (KV-based per-email cooldown + Turnstile on the login form)
- responses carry a Content Security Policy and baseline security headers
- do not add write endpoints without a deliberate authentication design

### Data and runtime

- review D1 usage and Worker logs for unexpected spikes
- keep the Cloudflare CLI (`cf`), Vite build tooling, Better Auth, and runtime dependencies current

## Supported Versions

Security updates should target the current deployed code on `main` and the latest production deployment.

## Disclosure Timeline

We aim to:

1. acknowledge receipt of the report within 48 hours
2. begin investigation and reproduce the issue
3. develop and test a fix
4. deploy a security fix if needed
5. notify the reporter of the resolution

We appreciate responsible disclosure and will credit you appropriately unless you prefer to remain anonymous.

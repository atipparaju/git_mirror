# Security policy

Git Mirror's core promise is that it is **read-only and local-only**: it never changes a repository, never makes network calls, and only serves its page to your own machine. A bug that breaks any of these is a security issue, and we treat it as one.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Include:

- what you did and what happened (steps, or a small script that builds a test repository),
- your OS, Node.js version (`node -v`) and Git version (`git --version`),
- the Git Mirror version (`gitmirror --version`).

You should get a reply within 7 days. Once a fix is ready we will publish a release and a GitHub security advisory, crediting you unless you ask us not to.

## What counts

In scope, for example:

- Git Mirror changing anything inside `.git` or the working folder, or running a git command outside its read-only allowlist (`src/git.ts`).
- Git Mirror causing a repository's hooks, filters, external diff tools or other configured programs to run.
- Another website, another local user, or a page in your browser reading repository data from the local server (token, `Host` or `Origin` checks bypassed, path traversal out of the web root).
- Any network request to a host other than your own machine.

Out of scope: problems that need an attacker who can already run commands as you, or that only affect the development tools (`npm run dev:web`, tests, the demo script).

## Supported versions

Only the latest release receives fixes while the project is pre-1.0.

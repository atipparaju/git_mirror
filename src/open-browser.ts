// Opens the page in the person's default browser. This is the only non-git process
// Git Mirror starts, and it never receives anything but our own localhost URL.
import { spawn } from 'node:child_process';

export function openBrowser(url: string): void {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/\?t=[0-9a-f]+$/.test(url)) return;
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* the URL is printed in the terminal anyway */
  }
}

import { render } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { BranchHistory, Change, ClientMessage, HistoryScope, ServerMessage, Snapshot } from '../../src/shared/types';
import { capture, play, type Rects } from './flip';
import { Graph } from './graph';
import { Banner, ChangeCard, StatusBar, Timeline } from './panels';
import { Zones } from './zones';
import { HistoryPlayer } from './history';
import { loadPref, savePref } from './util';
import { Wordmark } from './wordmark';
import './styles.css';

// The session token arrives in the URL once. The server also sets it as an HttpOnly
// cookie, so we remove it from the address bar and keep a copy for reconnecting.
function takeToken(): string | null {
  const url = new URL(location.href);
  const t = url.searchParams.get('t');
  try {
    if (t) sessionStorage.setItem('gitmirror.t', t);
    else return sessionStorage.getItem('gitmirror.t');
  } catch {
    /* storage blocked: the cookie still works */
  }
  if (t) {
    url.searchParams.delete('t');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  return t;
}
const token = takeToken();

interface Replay {
  change: Change;
  before: Snapshot;
  after: Snapshot;
}

function App() {
  const [live, setLive] = useState<Snapshot | null>(null);
  const [shown, setShown] = useState<Snapshot | null>(null);
  const [timeline, setTimeline] = useState<Change[]>([]);
  const [current, setCurrent] = useState<Change | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [connected, setConnected] = useState(false);
  const [mode, setMode] = useState<'learn' | 'focus'>('learn');
  const [presenter, setPresenter] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [announce, setAnnounce] = useState('');
  const [history, setHistory] = useState<BranchHistory | null>(null);
  // Each loaded history gets a fresh player (a new key), so it always starts from the beginning.
  const [historyId, setHistoryId] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [autoReplay, setAutoReplay] = useState(() => loadPref('autoReplay', 'off', ['on', 'off'] as const) === 'on');
  const [error, setError] = useState<string | null>(null);
  const autoReplayRef = useRef(autoReplay);
  autoReplayRef.current = autoReplay;
  const historyRef = useRef<BranchHistory | null>(null);
  historyRef.current = history;
  const ws = useRef<WebSocket | null>(null);
  const pending = useRef<{ rects: Rects; change: Change } | null>(null);
  const replayRef = useRef<Replay | null>(null);
  replayRef.current = replay;

  const send = useCallback((m: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);

  const requestHistory = useCallback(
    (snap: Snapshot, scope: HistoryScope) => {
      if (!snap.head.oid) return;
      setHistoryLoading(true);
      send({ type: 'history', branch: snap.head.kind === 'branch' ? snap.head.branch : null, scope });
    },
    [send],
  );

  // Animate: capture positions now, apply the new state, play after layout.
  const transition = useCallback((next: Snapshot, change: Change | null) => {
    if (change) pending.current = { rects: capture(), change };
    setShown(next);
  }, []);

  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    play(p.rects, p.change);
  }, [shown]);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${token ? `?t=${token}` : ''}`;
      const sock = new WebSocket(url);
      ws.current = sock;
      sock.onopen = () => setConnected(true);
      sock.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 1500);
      };
      sock.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as ServerMessage;
        if (msg.type === 'hello') {
          setLive(msg.snapshot);
          setShown(msg.snapshot);
          setTimeline(msg.timeline);
          setCurrent(msg.timeline[msg.timeline.length - 1] ?? null);
          setMode(loadPref('mode', msg.options.mode, ['learn', 'focus'] as const));
          setPresenter(loadPref('presenter', msg.options.presenter ? 'on' : 'off', ['on', 'off'] as const) === 'on');
        } else if (msg.type === 'change') {
          setLive(msg.snapshot);
          setTimeline((t) => {
            const base = msg.replacesId ? t.filter((c) => c.id !== msg.replacesId) : t;
            return [...base, msg.change];
          });
          setReplay(null);
          setCurrent(msg.change);
          setAnnounce(msg.change.explanation.title);
          transition(msg.snapshot, msg.change);
          // Optional: switching branches replays the new branch's history.
          if (msg.change.kind === 'switch' && autoReplayRef.current && msg.snapshot.head.oid) {
            setHistoryLoading(true);
            const b = msg.snapshot.head;
            ws.current?.send(JSON.stringify({ type: 'history', branch: b.kind === 'branch' ? b.branch : null, scope: historyRef.current?.scope ?? 'branch' } satisfies ClientMessage));
          }
        } else if (msg.type === 'history') {
          setHistoryLoading(false);
          setHistory(msg.history);
          setHistoryId((i) => i + 1);
        } else if (msg.type === 'error') {
          setHistoryLoading(false);
          setError(msg.message);
          setTimeout(() => setError(null), 6000);
        } else if (msg.type === 'snapshot') {
          setLive(msg.snapshot);
          if (!replayRef.current) setShown(msg.snapshot);
        } else if (msg.type === 'replay') {
          setReplay(msg);
          setCurrent(msg.change);
          setShown(msg.before);
          // Let the "before" state render, then animate to "after".
          requestAnimationFrame(() => requestAnimationFrame(() => transition(msg.after, msg.change)));
        }
      };
    };
    connect();
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(tick);
      ws.current?.close();
    };
  }, [transition]);

  const changeMode = (m: 'learn' | 'focus') => {
    setMode(m);
    savePref('mode', m);
  };
  const togglePresenter = () => {
    setPresenter((p) => {
      savePref('presenter', p ? 'off' : 'on');
      return !p;
    });
  };
  const backToLive = () => {
    setReplay(null);
    setCurrent(timeline[timeline.length - 1] ?? null);
    if (live) setShown(live);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]');
      // Esc always works, even from the scrubber or a checkbox; other keys wait until focus leaves the field.
      if (typing && e.key !== 'Escape') return;
      if (e.key === 'l' || e.key === 'L') changeMode(mode === 'learn' ? 'focus' : 'learn');
      else if (e.key === 'p' || e.key === 'P') togglePresenter();
      else if ((e.key === 'h' || e.key === 'H') && live && !historyRef.current) requestHistory(live, 'branch');
      else if (e.key === 'Escape' && historyRef.current) setHistory(null);
      else if (e.key === 'Escape' && replayRef.current) backToLive();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    document.documentElement.classList.toggle('presenter', presenter);
    document.documentElement.classList.toggle('focus', mode === 'focus');
  }, [presenter, mode]);

  useEffect(() => {
    if (live) document.title = `${live.repo.name} · Git Mirror`;
  }, [live?.repo.name]);

  const onLoadMore = useCallback(() => send({ type: 'more-history' }), [send]);

  if (!shown) {
    return (
      <div class="error-page" role="status">
        <h1>
          <Wordmark height={28} />
        </h1>
        <p>{connected ? 'Reading your repository…' : 'Connecting to gitmirror on this computer…'}</p>
        {!connected && <p class="note">If this stays here, check that gitmirror is still running in your terminal, and open the link it printed.</p>}
      </div>
    );
  }

  const learn = mode === 'learn';
  return (
    <div class="app">
      <StatusBar
        s={shown}
        connected={connected}
        learn={learn}
        presenter={presenter}
        onMode={changeMode}
        onPresenter={togglePresenter}
        historyOpen={!!history}
        onReplayHistory={() => (history ? setHistory(null) : live && requestHistory(live, 'branch'))}
      />
      <Banner s={shown} />
      {error && (
        <div class="banner conflict" role="alert">
          {error}
        </div>
      )}
      {replay && (
        <div class="banner info replay-bar" role="status">
          <span>
            <strong>Replaying</strong> a change from {new Date(replay.change.at).toLocaleTimeString()}. The picture shows the repository as it was then.
          </span>
          <span class="cmds">
            <button type="button" class="btn" onClick={() => send({ type: 'replay', changeId: replay.change.id })}>
              Play again
            </button>
            <button type="button" class="btn" aria-pressed="true" onClick={backToLive}>
              Back to live
            </button>
          </span>
        </div>
      )}
      {presenter && current && (
        <div class="headline" aria-hidden="true">
          <small>Last change</small>
          {current.explanation.title}
        </div>
      )}
      <div class="layout">
        <div class="side">
          {current && <ChangeCard change={current} snapshot={shown} learn={learn} />}
          <Timeline items={timeline} currentId={current?.id ?? null} onPick={(c) => send({ type: 'replay', changeId: c.id })} />
        </div>
        <div class="main">
          {history && live ? (
            <HistoryPlayer
              key={historyId}
              history={history}
              live={live}
              presenter={presenter}
              autoReplay={autoReplay}
              loading={historyLoading}
              onAutoReplay={(on) => {
                setAutoReplay(on);
                savePref('autoReplay', on ? 'on' : 'off');
              }}
              onScope={(scope) => requestHistory(live, scope)}
              onClose={() => setHistory(null)}
            />
          ) : (
            <>
              <Zones s={shown} now={now} />
              <Graph snapshot={shown} change={current} presenter={presenter} onLoadMore={onLoadMore} />
            </>
          )}
        </div>
      </div>
      <p class="footer">
        Git Mirror only reads your repository and never leaves this computer. Keys: <kbd>L</kbd> Learn/Focus · <kbd>P</kbd> presenter · <kbd>H</kbd> replay history (<kbd>Space</kbd> <kbd>←</kbd> <kbd>→</kbd>) · <kbd>Esc</kbd> back to live
      </p>
      <div class="sr-only" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

render(<App />, document.getElementById('app')!);

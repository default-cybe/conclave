/**
 * The meeting overlay (docs/design/MEETING-MODE.md 1.3, 3.4): setup, the
 * brief with "Start listening", the live view, and the end. Events come over
 * the WebSocket and are applied once per animation frame (frame.ts); the
 * page schedules nothing while nothing arrives, except one wake a minute for
 * the elapsed time and the socket's ping.
 *
 * Rules for this window (7.2): no <select>, no title= tooltips, no native
 * context menu, no alert or confirm, no file pickers. Each of those opens a
 * separate window that screen sharing captures.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { frameBuffer, levelSource, statusOrSame, type Levels } from './frame';
import { connectWs, type WsStatus } from './ws';
import { meetingApi, type MeetingApi, type Req } from './hub';
import { desktop, ipc } from './desktop';
import { applyEvent, emptyView, loadDetail, type MeetingView } from './model';
import type { DesktopMeetingStatus, MeetingEvent } from './wire';
import { Ready, Setup } from './Setup';
import { Handle, Live, type Ending } from './Live';
import { currentSize, setHover, setLive, setSize, startDock, useDock } from './dock';

export interface Conn {
  req: Req;
  baseUrl: string;
  token: string;
  WebSocketImpl?: typeof WebSocket;
}

export function Overlay({ conn, meetingId: first, signedIn }: { conn: Conn; meetingId?: string; signedIn: boolean }) {
  const api = useMemo(() => meetingApi(conn.req), [conn]);
  const [meetingId, setMeetingId] = useState(first);
  if (!signedIn)
    return (
      <Panel>
        <p className="ov-muted">Open meeting mode from the Conclave desktop app.</p>
      </Panel>
    );
  if (!meetingId)
    return (
      <Panel>
        <Setup
          api={api}
          req={conn.req}
          onCreated={(id) => {
            history.replaceState(null, '', `${location.pathname}?meeting=${encodeURIComponent(id)}`);
            setMeetingId(id);
          }}
        />
      </Panel>
    );
  return <MeetingScreen conn={conn} api={api} meetingId={meetingId} />;
}

/**
 * The resize grip in the panel's lower right corner: dragging it sets the window's
 * size (dock.ts setSize, kept on this device). The OS gives a borderless window no
 * resize edge on every platform, so the page does it.
 * shortcut: the grip grows right and down only, also docked on the right edge; a grip per edge if that bothers.
 */
function Grip() {
  const start = useRef<{ x: number; y: number; w: number; h: number }>(undefined);
  const frame = useRef<number>(undefined);
  return (
    <span
      className="ov-grip"
      aria-hidden
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.screenX, y: e.screenY, ...currentSize() };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const [x, y] = [e.screenX, e.screenY];
        if (frame.current !== undefined) cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => {
          frame.current = undefined;
          setSize(s.w + x - s.x, s.h + y - s.y);
        });
      }}
      onPointerUp={() => (start.current = undefined)}
      onPointerCancel={() => (start.current = undefined)}
    />
  );
}

/**
 * The window has a set size (dock.ts, 760 by 460 at first) and the panel fills it.
 * Docked, the panel slides out from its edge or grows down from the notch; `handle`
 * is what stays on screen while it is hidden (the live screen's tab or pill), and
 * only the live screen hides.
 */
export function Panel({ children, handle }: { children: React.ReactNode; handle?: React.ReactNode }) {
  const dock = useDock();
  const live = !!handle;
  useEffect(() => {
    startDock();
    setLive(live);
  }, [live]);
  const hidden = dock.active && dock.hidden && live;
  const notch = dock.active && dock.mode === 'notch';
  const style = notch && dock.pill ? ({ '--ov-pill-w': `${dock.pill.w}px`, '--ov-pill-h': `${dock.pill.h}px`, '--ov-notch-w': `${dock.notch?.w ?? 0}px` } as React.CSSProperties) : undefined;
  return (
    <div className="ov-dock" data-mode={dock.active ? dock.mode : 'free'} data-edge={dock.edge} data-hidden={hidden ? '' : undefined} style={style} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {live && (
        <div className="ov-handle" aria-hidden={!hidden}>
          {handle}
        </div>
      )}
      <main className={live ? 'ov-panel ov-panel-live' : 'ov-panel'} inert={hidden || undefined}>
        {children}
        {dock.active && <Grip />}
      </main>
    </div>
  );
}

/**
 * Loads the meeting and follows it over the socket; returns the cleanup. Once the
 * meeting has ended nothing more can arrive: the socket closes, so its ping stops too.
 */
export function followMeeting(o: { conn: Conn; api: MeetingApi; meetingId: string; view: MeetingView; notify: () => void; setWs: (s: WsStatus) => void; setError: (e?: string) => void }): () => void {
  const { conn, api, meetingId, view, notify, setError } = o;
  let stop = false;
  let sock: ReturnType<typeof connectWs> | undefined;
  const over = () => {
    if (view.meeting?.status !== 'ended' || !sock) return;
    const s = sock;
    // unset first: its "closed" is not "Hub offline"
    sock = undefined;
    s.close();
    if (!view.notes)
      void api
        .notes(meetingId)
        .then((n) => {
          if (stop || !n) return;
          view.notes = n;
          view.version++;
          notify();
        })
        .catch(() => undefined);
  };
  const load = async () => {
    try {
      const d = await api.get(meetingId);
      const msgs = await api.messages(d.sessionId).catch(() => []);
      if (stop) return;
      loadDetail(view, d, msgs);
      if (d.status === 'ended') view.notes = await api.notes(meetingId).catch(() => undefined);
      setError(undefined);
      sock?.resubscribe();
      notify();
      over();
    } catch (e) {
      if (!stop) setError(e instanceof Error ? e.message : String(e));
    }
  };
  const frame = frameBuffer<MeetingEvent>((events) => {
    let changed = false;
    for (const e of events) changed = applyEvent(view, e) || changed;
    if (changed) notify();
    over();
  });
  sock = connectWs({
    baseUrl: conn.baseUrl,
    token: conn.token,
    WebSocketImpl: conn.WebSocketImpl,
    sessions: () => (view.meeting ? [view.meeting.sessionId] : []),
    onEvent: (e) => {
      if (e.type.startsWith('meeting.') || e.type.startsWith('message.')) frame.push(e as unknown as MeetingEvent);
    },
    onStatus: (s) => sock && o.setWs(s),
    onResync: () => void load(),
  });
  void load();
  return () => {
    stop = true;
    frame.cancel();
    sock?.close();
  };
}

/** The meeting's view, kept up to date from the socket, one render per frame at most. */
function useMeetingView(conn: Conn, api: MeetingApi, meetingId: string) {
  const view = useRef<MeetingView>(emptyView()).current;
  const listeners = useRef(new Set<() => void>()).current;
  const [ws, setWs] = useState<WsStatus>('connecting');
  const [error, setError] = useState<string>();
  const notify = useCallback(() => {
    for (const fn of listeners) fn();
  }, [listeners]);

  useEffect(() => followMeeting({ conn, api, meetingId, view, notify, setWs, setError }), [conn, api, meetingId, view, notify]);

  const version = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => view.version,
  );
  return { view, version, ws, error };
}

const OFF: DesktopMeetingStatus = {
  live: false,
  paused: false,
  clickThrough: false,
  hiddenForShare: false,
  exclusion: 'unsupported',
  mic: { ok: false },
  system: { ok: false },
  stt: { state: 'loading' },
  queue: { stt: 0, upload: 0, dropped: 0 },
};

/** The desktop's status and channel levels; undefined status outside the desktop app. Levels paint at most once a frame. */
function useDesktop() {
  const [status, setStatus] = useState<DesktopMeetingStatus | undefined>(desktop() ? OFF : undefined);
  const [levels] = useState(levelSource);
  useEffect(() => {
    const d = desktop();
    if (!d) return;
    let alive = true;
    const offs: (() => void)[] = [];
    void ipc.status()?.then((s) => alive && s && setStatus((p) => statusOrSame(p, s)), () => undefined);
    const lv = frameBuffer<Levels>((all) => levels.set(all[all.length - 1]!));
    void d.listen<DesktopMeetingStatus>('meeting://status', (e) => setStatus((p) => statusOrSame(p, e.payload))).then((off) => (alive ? offs.push(off) : off()));
    void d.listen<{ me: number; them: number }>('meeting://level', (e) => lv.push(e.payload)).then((off) => (alive ? offs.push(off) : off()));
    return () => {
      alive = false;
      lv.cancel();
      for (const off of offs) off();
    };
  }, [levels]);
  return { status, levels };
}

/**
 * Ready before listening, the live screen while it listens, and still the live screen while its
 * End sends the last words or offers Retry: the capture is off then, but the hub may not have a
 * word yet (still 'ready'), and the Ready screen would lose the Retry (web-6). Pure, for tests.
 */
export function showsReady(status: string, listening: boolean, ending: Ending | undefined): boolean {
  return (status === 'preparing' || status === 'ready') && !listening && ending === undefined;
}

function MeetingScreen({ conn, api, meetingId }: { conn: Conn; api: MeetingApi; meetingId: string }) {
  const { view, ws, error } = useMeetingView(conn, api, meetingId);
  const { status, levels } = useDesktop();
  const ending = useState<Ending>();
  const m = view.meeting;
  if (!m)
    return (
      <Panel>
        <p className={error ? 'ov-fault' : 'ov-muted'}>{error ?? 'Loading the meeting'}</p>
      </Panel>
    );
  const listening = !!status?.live && status.meetingId === m.id;
  if (showsReady(m.status, listening, ending[0]))
    return (
      <Panel>
        <Ready api={api} view={view} desktop={status} />
      </Panel>
    );
  if (m.status === 'ending' || m.status === 'ended' || m.status === 'failed')
    return (
      <Panel>
        <Ended api={api} view={view} wasListening={listening} />
      </Panel>
    );
  return (
    <Panel handle={<Handle levels={levels} paused={status?.live ? status.paused : m.status === 'paused'} failed={status?.stt.state === 'failed'} />}>
      <Live api={api} view={view} desktop={status} levels={levels} ws={ws} ending={ending} />
    </Panel>
  );
}

function Ended({ api, view, wasListening }: { api: MeetingApi; view: MeetingView; wasListening: boolean }) {
  const m = view.meeting!;
  const [saved, setSaved] = useState<'saving' | 'saved' | string>(m.memoryId ? 'saved' : '');
  // the hub ended it while this app still listened (a 409 on segments): Rust stops on its own (3.5)
  useEffect(() => {
    if (wasListening) void ipc.stop()?.catch(() => undefined);
  }, [wasListening]);
  const words = m.status === 'failed' ? `Meeting failed${m.error ? `: ${m.error}` : ''}` : m.status === 'ending' ? 'Writing the notes' : 'Meeting ended';
  return (
    <div className="ov-stack">
      <p className={m.status === 'failed' ? 'ov-fault' : 'ov-state'} aria-live="polite">
        {wasListening && m.status !== 'ending' ? 'Meeting ended on the hub' : words}
      </p>
      <h1 className="ov-title">{m.title}</h1>
      {view.notes ? (
        <>
          <p className="ov-body">{view.notes.summary}</p>
          {view.notes.actionItems.some((a) => a.who === 'me') && (
            <ul className="ov-list">
              {view.notes.actionItems
                .filter((a) => a.who === 'me')
                .map((a, i) => (
                  <li key={i}>
                    {a.what}
                    {a.due ? `, by ${a.due}` : ''}
                  </li>
                ))}
            </ul>
          )}
          <p className="ov-muted">Full notes are on the meeting page in Conclave.</p>
        </>
      ) : (
        m.status === 'ended' && <p className="ov-muted">The notes are on the meeting page in Conclave.</p>
      )}
      {saved !== '' && saved !== 'saving' && saved !== 'saved' && <p className="ov-fault">{saved}</p>}
      <div className="ov-row">
        {view.notes &&
          (saved === 'saved' ? (
            <span className="ov-muted">Saved to memory</span>
          ) : (
            <button
              type="button"
              className="ov-btn ov-primary"
              disabled={saved === 'saving'}
              onClick={() => {
                setSaved('saving');
                api.saveMemory(m.id).then(
                  () => setSaved('saved'),
                  (e: Error) => setSaved(e.message),
                );
              }}
            >
              {saved === 'saving' ? 'Saving' : 'Save to memory'}
            </button>
          ))}
        <button type="button" className="ov-btn" onClick={() => void ipc.hide()}>
          Close
        </button>
      </div>
    </div>
  );
}

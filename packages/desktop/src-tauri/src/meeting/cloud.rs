//! Cloud speech to text: AssemblyAI Universal-Streaming v3 or Deepgram nova-3,
//! one websocket per channel straight from this app to the provider, with a
//! short-lived credential the hub mints (`POST /api/meetings/:id/stt-token`; the
//! API key stays on the hub). Audio goes up as 16 kHz mono s16le in 50 ms frames;
//! the provider's partials and finals (its endpointing ends a turn) become the
//! same segments the local model makes. Both sockets open when the meeting starts and stay
//! open through silence (Deepgram's KeepAlive every 5 s), so the first word after a quiet
//! spell does not wait for a token, TLS and a handshake; only a pause closes them. A dropped socket reconnects with a fresh
//! token after 0.5, 1, 2, 4, 8 s and keeps trying for the whole meeting; after three
//! failures in a row without a word back the overlay shows why, with a Retry. It never
//! hands the channel to the local model: that runs only when the owner chose Local.
//! Logs say which provider and why it failed; never the token or the audio.

use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;
use tauri::Url;
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

use super::stt::{clean, Seqs};
use super::wire::{now_ms, Channel, Segment};

/// 50 ms at 16 kHz: AssemblyAI takes 50 to 1000 ms per message, Deepgram any size.
pub const FRAME_SAMPLES: usize = 800;
pub const FRAME_MS: u64 = 50;
/// One frame for the socket: the unix ms its first sample was captured, and its s16le bytes.
pub type Frame = (i64, Vec<u8>);
/// A frame captured this much later than the audio sent before it ends starts a new span
/// (`Clock`): the capture paused, or the macOS tap sent nothing while no sound played.
const GAP_MS: i64 = 200;
/// Spans kept per socket: turns name recent audio only.
const SPANS: usize = 256;
/// Frames waiting between the capture worker and the socket (10 s): capture starts before the
/// first token is back (the hub waits up to 8 s on the provider), so the opening words wait here.
pub const FEED_FRAMES: usize = 200;
/// `run`'s only error: the owner chose Local in Settings, so the caller loads the model here.
pub const LOCAL: &str = "local speech to text was chosen";
/// Connection failures in a row (no word back in between) before the overlay says so. The
/// loop keeps retrying the cloud with backoff after that: it never falls back to local.
pub const MAX_FAILURES: u32 = 3;
/// Bumped by the overlay's Retry (`retry_now`): a backoff wait ends at once.
static RETRY: AtomicU64 = AtomicU64::new(0);
const READ_POLL: Duration = Duration::from_millis(20);
#[cfg(not(test))]
const KEEPALIVE_EVERY: Duration = Duration::from_secs(5);
#[cfg(test)]
const KEEPALIVE_EVERY: Duration = Duration::from_millis(200);
const CLOSE_WAIT: Duration = Duration::from_secs(2);
/// After stop, how long the capture worker has to send its last frames and close the feed (web-6).
const FLUSH_WAIT: Duration = Duration::from_secs(1);
/// Paused with no frame for this long: the session ends, so no provider session stays
/// open and billed while the owner paused; it opens again when listening resumes.
/// Silence without a pause keeps the socket (the macOS tap sends nothing then).
#[cfg(not(test))]
const IDLE_CLOSE: Duration = Duration::from_secs(15);
#[cfg(test)]
const IDLE_CLOSE: Duration = Duration::from_millis(300);

/// Why a session ended without an error.
#[derive(Debug, PartialEq, Eq)]
enum Ended {
    Stop,
    Paused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Assemblyai,
    Deepgram,
}

impl Provider {
    pub fn name(self) -> &'static str {
        match self {
            Provider::Assemblyai => "assemblyai",
            Provider::Deepgram => "deepgram",
        }
    }
    fn close_msg(self) -> &'static str {
        match self {
            Provider::Assemblyai => r#"{"type":"Terminate"}"#,
            Provider::Deepgram => r#"{"type":"CloseStream"}"#,
        }
    }
    fn keepalive(self) -> Option<&'static str> {
        match self {
            Provider::Assemblyai => None,
            Provider::Deepgram => Some(r#"{"type":"KeepAlive"}"#),
        }
    }
}

/// The hub's answer to `POST /api/meetings/:id/stt-token`. No Debug: it holds the token.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SttToken {
    pub provider: Provider,
    pub url: String,
    pub token: String,
    pub expires_at: i64,
}

pub enum TokenError {
    /// 409: meetings.stt is Local (only then; a missing key is 412, a Failed).
    Local,
    Failed(String),
}

impl SttToken {
    /// Still good for 5 s more; `expiresAt` in unix ms (seconds are accepted too).
    pub fn fresh(&self, now: i64) -> bool {
        let exp = if self.expires_at < 100_000_000_000 { self.expires_at * 1000 } else { self.expires_at };
        exp > now + 5000
    }

    /// The socket URL, with the audio format (and AssemblyAI's token) added where the
    /// hub left them out, and the Authorization header Deepgram wants: Bearer for a
    /// JWT from /v1/auth/grant, Token for a temporary API key.
    pub fn request(&self) -> Result<(Url, Option<String>), String> {
        let mut url = Url::parse(&self.url).map_err(|e| format!("bad speech to text address: {e}"))?;
        if !matches!(url.scheme(), "wss" | "ws") {
            return Err("the speech to text address is not a websocket".into());
        }
        let have: Vec<String> = url.query_pairs().map(|(k, _)| k.into_owned()).collect();
        let mut add = |k: &str, v: &str| {
            if !have.iter().any(|h| h == k) {
                url.query_pairs_mut().append_pair(k, v);
            }
        };
        add("sample_rate", "16000");
        match self.provider {
            Provider::Assemblyai => {
                add("encoding", "pcm_s16le");
                add("token", &self.token);
                Ok((url, None))
            }
            Provider::Deepgram => {
                add("encoding", "linear16");
                add("channels", "1");
                let scheme = if self.token.matches('.').count() == 2 { "Bearer" } else { "Token" };
                Ok((url, Some(format!("{scheme} {}", self.token))))
            }
        }
    }
}

/// 16 kHz samples to s16le frames of exactly `FRAME_SAMPLES`.
#[derive(Default)]
pub struct Framer {
    buf: Vec<u8>,
}

impl Framer {
    pub fn push(&mut self, samples: &[f32], mut out: impl FnMut(Vec<u8>)) {
        for s in samples {
            let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
            self.buf.extend_from_slice(&v.to_le_bytes());
            if self.buf.len() == FRAME_SAMPLES * 2 {
                out(std::mem::replace(&mut self.buf, Vec::with_capacity(FRAME_SAMPLES * 2)));
            }
        }
    }
}

/// One view of a turn: times in ms from the start of this socket's audio.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub text: String,
    pub is_final: bool,
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Provider messages to turns.
pub enum Mapper {
    /// `formatted`: format_turns=true, so the final is the formatted copy of the end of turn.
    Assembly { formatted: bool },
    /// Deepgram finalizes pieces (`is_final`) and ends the utterance (`speech_final`,
    /// `UtteranceEnd`): the pieces are joined into one turn.
    Deepgram { done: Vec<String>, start_ms: Option<u64>, end_ms: u64 },
}

fn ms(v: &Value) -> u64 {
    (v.as_f64().unwrap_or(0.0) * 1000.0).max(0.0) as u64
}

impl Mapper {
    pub fn new(p: Provider, url: &Url) -> Self {
        match p {
            Provider::Assemblyai => Mapper::Assembly { formatted: url.query_pairs().any(|(k, v)| k == "format_turns" && v == "true") },
            Provider::Deepgram => Mapper::Deepgram { done: Vec::new(), start_ms: None, end_ms: 0 },
        }
    }

    pub fn on_text(&mut self, text: &str) -> Result<Option<Turn>, String> {
        let v: Value = serde_json::from_str(text).map_err(|e| format!("unreadable message from the provider: {e}"))?;
        let kind = v["type"].as_str().unwrap_or("");
        if let Some(e) = v.get("error").and_then(Value::as_str) {
            return Err(format!("provider error: {e}"));
        }
        if kind == "Error" {
            let d = v["description"].as_str().or(v["message"].as_str()).unwrap_or("unknown");
            return Err(format!("provider error: {d}"));
        }
        match self {
            Mapper::Assembly { formatted } => {
                if kind != "Turn" {
                    return Ok(None);
                }
                let end_of_turn = v["end_of_turn"].as_bool().unwrap_or(false);
                let is_final = end_of_turn && (v["turn_is_formatted"].as_bool().unwrap_or(false) || !*formatted);
                let words = v["words"].as_array().cloned().unwrap_or_default();
                // a partial's transcript has only its finished words; the words list has the newest too
                let text = match v["transcript"].as_str().map(str::trim) {
                    Some(t) if is_final && !t.is_empty() => t.to_string(),
                    t => {
                        let w: Vec<&str> = words.iter().filter_map(|w| w["text"].as_str()).collect();
                        if w.is_empty() { t.unwrap_or("").to_string() } else { w.join(" ") }
                    }
                };
                if text.trim().is_empty() {
                    return Ok(None);
                }
                let start_ms = words.first().and_then(|w| w["start"].as_u64()).unwrap_or(0);
                let end_ms = words.last().and_then(|w| w["end"].as_u64()).unwrap_or(start_ms);
                Ok(Some(Turn { text, is_final, start_ms, end_ms }))
            }
            Mapper::Deepgram { done, start_ms, end_ms } => {
                match kind {
                    "UtteranceEnd" => return Ok(Self::take(done, start_ms, *end_ms)),
                    "Results" => {}
                    _ => return Ok(None),
                }
                let t = v["channel"]["alternatives"][0]["transcript"].as_str().unwrap_or("").trim().to_string();
                let (s, e) = (ms(&v["start"]), ms(&v["start"]) + ms(&v["duration"]));
                if v["is_final"].as_bool().unwrap_or(false) {
                    if !t.is_empty() {
                        done.push(t);
                        start_ms.get_or_insert(s);
                        *end_ms = e;
                    }
                    if v["speech_final"].as_bool().unwrap_or(false) {
                        return Ok(Self::take(done, start_ms, *end_ms));
                    }
                    if done.is_empty() {
                        return Ok(None);
                    }
                    return Ok(Some(Turn { text: done.join(" "), is_final: false, start_ms: start_ms.unwrap_or(s), end_ms: *end_ms }));
                }
                if t.is_empty() && done.is_empty() {
                    return Ok(None);
                }
                let text = done.iter().map(String::as_str).chain((!t.is_empty()).then_some(t.as_str())).collect::<Vec<_>>().join(" ");
                Ok(Some(Turn { text, is_final: false, start_ms: start_ms.unwrap_or(s), end_ms: e }))
            }
        }
    }

    fn take(done: &mut Vec<String>, start_ms: &mut Option<u64>, end_ms: u64) -> Option<Turn> {
        if done.is_empty() {
            return None;
        }
        let text = std::mem::take(done).join(" ");
        Some(Turn { text, is_final: true, start_ms: start_ms.take().unwrap_or(0), end_ms })
    }
}

/// A websocket's byte stream: TLS for wss, plain for ws (the tests' local server).
pub enum Stream {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Stream {
    fn tcp(&self) -> &TcpStream {
        match self {
            Stream::Plain(s) => s,
            Stream::Tls(s) => &s.sock,
        }
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Stream::Plain(s) => s.read(buf),
            Stream::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Stream::Plain(s) => s.write(buf),
            Stream::Tls(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Stream::Plain(s) => s.flush(),
            Stream::Tls(s) => s.flush(),
        }
    }
}

fn tls_config() -> Result<Arc<rustls::ClientConfig>, String> {
    static CONFIG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    if let Some(c) = CONFIG.get() {
        return Ok(c.clone());
    }
    let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    let c = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(CONFIG.get_or_init(|| Arc::new(c)).clone())
}

/// Opens the socket (IPv4 first, like the hub connection), then polls reads every 20 ms.
pub fn connect(url: &Url, auth: Option<&str>) -> Result<WebSocket<Stream>, String> {
    let host = url.host_str().ok_or("no host in the speech to text address")?.to_string();
    let port = url.port_or_known_default().ok_or("no port in the speech to text address")?;
    let addrs = crate::hub::ipv4_first((host.as_str(), port).to_socket_addrs().map_err(|e| format!("{host}: {e}"))?.collect());
    let mut last = format!("{host}: no address");
    let mut tcp = None;
    for a in addrs {
        match TcpStream::connect_timeout(&a, Duration::from_secs(5)) {
            Ok(s) => {
                tcp = Some(s);
                break;
            }
            Err(e) => last = format!("{host}: {e}"),
        }
    }
    let tcp = tcp.ok_or(last)?;
    let _ = tcp.set_nodelay(true);
    tcp.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    tcp.set_write_timeout(Some(Duration::from_secs(5))).map_err(|e| e.to_string())?;
    let stream = if url.scheme() == "wss" {
        let name = rustls::pki_types::ServerName::try_from(host.clone()).map_err(|e| e.to_string())?;
        let conn = rustls::ClientConnection::new(tls_config()?, name).map_err(|e| e.to_string())?;
        Stream::Tls(Box::new(rustls::StreamOwned::new(conn, tcp)))
    } else {
        Stream::Plain(tcp)
    };
    let mut req = url.as_str().into_client_request().map_err(|e| e.to_string())?;
    if let Some(a) = auth {
        let v = tungstenite::http::HeaderValue::from_str(a).map_err(|_| "bad credential from the hub")?;
        req.headers_mut().insert("Authorization", v);
    }
    let (ws, _) = tungstenite::client(req, stream).map_err(|e| format!("{host}: {e}"))?;
    ws.get_ref().tcp().set_read_timeout(Some(READ_POLL)).map_err(|e| e.to_string())?;
    Ok(ws)
}

/// A socket's audio time (ms from its first frame) to the wall time it was captured.
/// Frames go up back to back, so audio time drifts from the clock across a capture gap
/// and runs ahead of it while a backlog queued before the connect goes up in a burst.
#[derive(Default)]
struct Clock {
    sent_ms: u64,
    /// (audio ms, capture unix ms) where each run of back to back frames starts.
    spans: Vec<(u64, i64)>,
}

impl Clock {
    fn sent(&mut self, at: i64) {
        let expected = self.spans.last().map(|&(a, w)| w + (self.sent_ms - a) as i64);
        // frames drained together share a stamp (earlier than expected): still back to back
        if expected.map_or(true, |e| at > e + GAP_MS) {
            if self.spans.len() >= SPANS {
                self.spans.remove(0);
            }
            self.spans.push((self.sent_ms, at));
        }
        self.sent_ms += FRAME_MS;
    }

    fn wall(&self, audio_ms: u64) -> Option<i64> {
        let &(a, w) = self.spans.iter().rev().find(|(a, _)| *a <= audio_ms).or(self.spans.first())?;
        Some(w + audio_ms as i64 - a as i64)
    }
}

/// Sends frames and reads turns until `stop` or a pause with no frame for `IDLE_CLOSE`
/// (then the provider's close message and up to 2 s for its last words) or until the socket fails.
#[allow(clippy::too_many_arguments)]
fn session<S: Read + Write>(
    ws: &mut WebSocket<S>,
    p: Provider,
    mapper: &mut Mapper,
    rx: &Receiver<Frame>,
    stop: &AtomicBool,
    paused: &AtomicBool,
    clock: &mut Clock,
    mut on: impl FnMut(Turn, &Clock),
) -> Result<Ended, String> {
    let mut last_send = Instant::now();
    let mut last_frame = Instant::now();
    let mut closing: Option<Instant> = None;
    let mut stopped: Option<Instant> = None;
    let mut why = Ended::Stop;
    let err = |e: tungstenite::Error| e.to_string();
    loop {
        match closing {
            None => {
                // stop: the capture worker drops the feed after its last frames; close then, or after FLUSH_WAIT
                let mut ending = stop.load(Ordering::Relaxed) && stopped.get_or_insert_with(Instant::now).elapsed() >= FLUSH_WAIT;
                loop {
                    match rx.try_recv() {
                        Ok((at, f)) => {
                            ws.send(Message::Binary(f.into())).map_err(err)?;
                            clock.sent(at);
                            last_send = Instant::now();
                            last_frame = last_send;
                        }
                        Err(TryRecvError::Empty) => break,
                        Err(TryRecvError::Disconnected) => {
                            ending = true;
                            break;
                        }
                    }
                }
                if !ending && paused.load(Ordering::Relaxed) && last_frame.elapsed() >= IDLE_CLOSE {
                    ending = true;
                    why = Ended::Paused;
                }
                if ending {
                    ws.send(Message::Text(p.close_msg().to_string().into())).map_err(err)?;
                    closing = Some(Instant::now());
                } else if let Some(k) = p.keepalive().filter(|_| last_send.elapsed() >= KEEPALIVE_EVERY) {
                    ws.send(Message::Text(k.to_string().into())).map_err(err)?;
                    last_send = Instant::now();
                }
            }
            Some(at) if at.elapsed() >= CLOSE_WAIT => {
                let _ = ws.close(None);
                return Ok(why);
            }
            Some(_) => {}
        }
        match ws.read() {
            Ok(Message::Text(t)) => {
                if let Some(turn) = mapper.on_text(t.as_str())? {
                    on(turn, &*clock);
                }
            }
            Ok(Message::Close(f)) => {
                if closing.is_some() {
                    return Ok(why);
                }
                let why = f.map(|f| format!("{} {}", u16::from(f.code), f.reason.as_str())).unwrap_or_default();
                return Err(format!("closed by the provider: {why}"));
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            // closing anyway: a provider that drops the socket after our close message is done, not failed
            Err(_) if closing.is_some() => return Ok(why),
            Err(e) => return Err(err(e)),
        }
    }
}

/// Turns to segments, with the seq shared with the local model. The last partial of a
/// socket that drops becomes a final, so no turn is lost with the socket.
struct Out<'a, F: FnMut(Segment)> {
    channel: Channel,
    /// The meeting's start, unix ms: segment times are ms from it.
    t0: i64,
    seqs: &'a Mutex<Seqs>,
    out: F,
    pending: Option<Turn>,
    heard: bool,
}

impl<F: FnMut(Segment)> Out<'_, F> {
    fn turn(&mut self, t: Turn, clock: &Clock) {
        self.heard = true;
        let text = clean(&t.text);
        if text.is_empty() {
            return;
        }
        self.pending = (!t.is_final).then(|| t.clone());
        let seq = self.seqs.lock().unwrap().next(self.channel, t.is_final);
        let now = now_ms();
        let wall = |ms: u64| clock.wall(ms).unwrap_or(now);
        let start_ms = (wall(t.start_ms) - self.t0).max(0) as u64;
        (self.out)(Segment {
            seq,
            channel: self.channel,
            start_ms,
            end_ms: ((wall(t.end_ms) - self.t0).max(0) as u64).max(start_ms),
            text,
            is_final: t.is_final,
            // capture time, so a backlog sent after the connect still counts its wait; the min is a guard
            speech_end_at: Some(wall(t.end_ms).min(now)),
            final_at: Some(now),
        });
    }

    fn finish(&mut self, clock: &Clock) {
        if let Some(t) = self.pending.take() {
            self.turn(Turn { is_final: true, ..t }, clock);
        }
    }
}

/// The `meeting-cloud-me` / `meeting-cloud-them` loop. Connects at once, before the first
/// frame (audio waits in `rx` meanwhile), and keeps the session through silence. A pause
/// with no frame for `IDLE_CLOSE` ends it; it opens again when listening resumes. A token that fails is retried like a
/// socket that fails, for as long as the meeting runs. `state` hears Ok(provider) for
/// each new session and Err(why) after `MAX_FAILURES` failures in a row (and on each
/// failure after). Returns Ok on `stop`, or Err(`LOCAL`) when the owner chose Local.
#[allow(clippy::too_many_arguments)]
pub fn run(
    channel: Channel,
    mut first_token: Option<SttToken>,
    mut token: impl FnMut() -> Result<SttToken, TokenError>,
    rx: &Receiver<Frame>,
    stop: &AtomicBool,
    paused: &AtomicBool,
    t0: i64,
    seqs: &Mutex<Seqs>,
    mut state: impl FnMut(Result<Provider, String>),
    mut out: impl FnMut(Segment),
) -> Result<(), String> {
    let ch = match channel {
        Channel::Me => "me",
        Channel::Them => "them",
    };
    let mut failures = 0u32;
    while !stop.load(Ordering::Relaxed) {
        // paused: no socket is open (or billed); audio waits in rx through a retry, none is lost
        if paused.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        let asked = Instant::now();
        let tok = match first_token.take().filter(|t| t.fresh(now_ms())).map(Ok).unwrap_or_else(&mut token) {
            Ok(t) => t,
            Err(TokenError::Local) => return Err(LOCAL.into()),
            Err(TokenError::Failed(e)) => {
                log::warn!("meeting: {ch}: speech to text token: {e}");
                failures += 1;
                if failures >= MAX_FAILURES {
                    state(Err(format!("no speech to text token: {e}")));
                }
                wait(stop, super::upload::backoff(failures - 1));
                continue;
            }
        };
        let p = tok.provider;
        let socket = tok.request().and_then(|(url, auth)| Ok((connect(&url, auth.as_deref())?, url)));
        let (mut ws, url) = match socket {
            Ok(v) => v,
            Err(e) => {
                log::warn!("meeting: {ch}: {} connect failed: {e}", p.name());
                failures += 1;
                if failures >= MAX_FAILURES {
                    state(Err(format!("{} unreachable: {e}", p.name())));
                }
                wait(stop, super::upload::backoff(failures - 1));
                continue;
            }
        };
        log::info!(
            "meeting: {ch}: streaming to {} at {}{} (token and connect {} ms)",
            p.name(),
            url.host_str().unwrap_or(""),
            url.path(),
            asked.elapsed().as_millis()
        );
        state(Ok(p));
        let mut o = Out { channel, t0, seqs, out: &mut out, pending: None, heard: false };
        let mut mapper = Mapper::new(p, &url);
        let mut clock = Clock::default();
        let r = session(&mut ws, p, &mut mapper, rx, stop, paused, &mut clock, |t, c| o.turn(t, c));
        o.finish(&clock);
        match r {
            Ok(Ended::Stop) => return Ok(()),
            Ok(Ended::Paused) => {
                log::info!("meeting: {ch}: paused for {} s, {} session closed until listening resumes", IDLE_CLOSE.as_secs(), p.name());
                failures = 0;
            }
            Err(e) => {
                log::warn!("meeting: {ch}: {} socket: {e}", p.name());
                if o.heard {
                    failures = 0;
                }
                failures += 1;
                if failures >= MAX_FAILURES {
                    state(Err(format!("{}: {e}", p.name())));
                }
                wait(stop, super::upload::backoff(failures - 1));
            }
        }
    }
    Ok(())
}

/// The overlay's Retry: every channel waiting out a backoff tries again now.
pub fn retry_now() {
    RETRY.fetch_add(1, Ordering::Relaxed);
}

fn wait(stop: &AtomicBool, total: Duration) {
    let until = Instant::now() + total;
    let asked = RETRY.load(Ordering::Relaxed);
    while !stop.load(Ordering::Relaxed) && Instant::now() < until && RETRY.load(Ordering::Relaxed) == asked {
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::sync_channel;

    fn token(provider: Provider, url: &str, token: &str) -> SttToken {
        SttToken { provider, url: url.into(), token: token.into(), expires_at: now_ms() + 60_000 }
    }

    fn frame() -> Frame {
        (now_ms(), vec![0u8; FRAME_SAMPLES * 2])
    }

    #[test]
    fn audio_time_maps_to_capture_time_across_gaps_and_bursts() {
        let mut c = Clock::default();
        assert_eq!(c.wall(0), None);
        // 4 frames drained together (one stamp), then one on time: one span
        for at in [1000, 1000, 1000, 1000, 1200] {
            c.sent(at);
        }
        assert_eq!(c.wall(120), Some(1120));
        // 5 s with no buffers (the macOS tap while silent): audio time 250 ms is wall 6000
        c.sent(6000);
        assert_eq!(c.wall(240), Some(1240));
        assert_eq!(c.wall(300), Some(6050));
        assert_eq!(c.spans.len(), 2);
    }

    /// Frames queued 1.5 s before the socket opened (token and connect): the end of speech
    /// is the end's capture time, not the connect time plus audio time clamped to now (0 ms).
    #[test]
    fn speech_end_at_is_capture_time_for_frames_queued_before_the_connect() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/listen", listener.local_addr().unwrap());
        let (tx, rx) = sync_channel(FEED_FRAMES);
        let first = now_ms() - 1500;
        for i in 0..20 {
            tx.send((first + i * FRAME_MS as i64, vec![0u8; FRAME_SAMPLES * 2])).unwrap();
        }
        let server = std::thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(s).unwrap_or_else(|_| panic!("server handshake"));
            let mut frames = 0;
            while frames < 20 {
                if let Message::Binary(_) = ws.read().unwrap() {
                    frames += 1;
                }
            }
            let reply = r#"{"type":"Results","start":0.4,"duration":0.6,"is_final":true,"speech_final":true,"channel":{"alternatives":[{"transcript":"what about latency?"}]}}"#;
            ws.send(Message::Text(reply.to_string().into())).unwrap();
            while ws.read().is_ok() {}
        });
        let stop = Arc::new(AtomicBool::new(false));
        let got = Arc::new(Mutex::new(Vec::new()));
        let t0 = first - 10_000;
        let client = {
            let (stop, got) = (stop.clone(), got.clone());
            std::thread::spawn(move || {
                let seqs = Mutex::new(Seqs::default());
                let tok = token(Provider::Deepgram, &url, "k");
                run(Channel::Them, Some(tok), || Err(TokenError::Local), &rx, &stop, &AtomicBool::new(false), t0, &seqs, |_| {}, |s| got.lock().unwrap().push(s))
            })
        };
        let until = Instant::now() + Duration::from_secs(5);
        while got.lock().unwrap().is_empty() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        stop.store(true, Ordering::Relaxed);
        assert!(client.join().unwrap().is_ok());
        server.join().unwrap();
        let got = got.lock().unwrap();
        let s = &got[0];
        let (end, fin) = (s.speech_end_at.unwrap(), s.final_at.unwrap());
        assert_eq!(end, first + 1000);
        assert!(end <= fin);
        assert!(fin - end >= 500, "end of speech to final: {} ms", fin - end);
        assert_eq!((s.start_ms, s.end_ms), (10_400, 11_000));
        drop(tx);
    }

    #[test]
    fn frames_are_50ms_of_little_endian_s16() {
        let mut f = Framer::default();
        let mut out = Vec::new();
        let mut samples = vec![0.5f32; 1000];
        samples[0] = -2.0;
        f.push(&samples, |b| out.push(b));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].len(), FRAME_SAMPLES * 2);
        assert_eq!(i16::from_le_bytes([out[0][0], out[0][1]]), -32767);
        assert_eq!(i16::from_le_bytes([out[0][2], out[0][3]]), 16383);
        f.push(&vec![0.0; 600], |b| out.push(b));
        assert_eq!(out.len(), 2, "200 left over plus 600 make the next frame");
    }

    #[test]
    fn requests_add_what_the_hub_left_out() {
        let (u, auth) = token(Provider::Assemblyai, "wss://streaming.assemblyai.com/v3/ws?sample_rate=16000&format_turns=true", "tmp1").request().unwrap();
        assert_eq!(u.query(), Some("sample_rate=16000&format_turns=true&encoding=pcm_s16le&token=tmp1"));
        assert!(auth.is_none());
        let (u, auth) = token(Provider::Deepgram, "wss://api.deepgram.com/v1/listen?model=nova-3", "a.b.c").request().unwrap();
        assert_eq!(u.query(), Some("model=nova-3&sample_rate=16000&encoding=linear16&channels=1"));
        assert_eq!(auth.as_deref(), Some("Bearer a.b.c"));
        let (_, auth) = token(Provider::Deepgram, "wss://api.deepgram.com/v1/listen", "key123").request().unwrap();
        assert_eq!(auth.as_deref(), Some("Token key123"));
        assert!(token(Provider::Deepgram, "https://x", "k").request().is_err());
    }

    #[test]
    fn tokens_expire_in_ms_or_seconds() {
        let now = 1_800_000_000_000;
        let t = |expires_at| SttToken { expires_at, ..token(Provider::Deepgram, "wss://x", "k") };
        assert!(t(now + 30_000).fresh(now));
        assert!(!t(now + 1_000).fresh(now));
        assert!(t(now / 1000 + 60).fresh(now));
    }

    #[test]
    fn assemblyai_partials_and_the_formatted_final() {
        let url = Url::parse("wss://x/v3/ws?format_turns=true").unwrap();
        let mut m = Mapper::new(Provider::Assemblyai, &url);
        assert_eq!(m.on_text(r#"{"type":"Begin","id":"s1","expires_at":1}"#).unwrap(), None);
        let partial = r#"{"type":"Turn","turn_order":0,"end_of_turn":false,"turn_is_formatted":false,"transcript":"where",
            "words":[{"text":"where","start":120,"end":400,"word_is_final":true},{"text":"are","start":410,"end":600,"word_is_final":false}]}"#;
        assert_eq!(m.on_text(partial).unwrap(), Some(Turn { text: "where are".into(), is_final: false, start_ms: 120, end_ms: 600 }));
        let raw_end = r#"{"type":"Turn","end_of_turn":true,"turn_is_formatted":false,"transcript":"where are we",
            "words":[{"text":"where","start":120,"end":400},{"text":"we","start":700,"end":900}]}"#;
        assert!(!m.on_text(raw_end).unwrap().unwrap().is_final, "the unformatted end of turn waits for its formatted copy");
        let fmt = r#"{"type":"Turn","end_of_turn":true,"turn_is_formatted":true,"transcript":"Where are we?",
            "words":[{"text":"Where","start":120,"end":400},{"text":"we?","start":700,"end":900}]}"#;
        assert_eq!(m.on_text(fmt).unwrap(), Some(Turn { text: "Where are we?".into(), is_final: true, start_ms: 120, end_ms: 900 }));
        // without format_turns the end of turn is the final
        let mut m = Mapper::new(Provider::Assemblyai, &Url::parse("wss://x/v3/ws").unwrap());
        assert!(m.on_text(raw_end).unwrap().unwrap().is_final);
        assert!(m.on_text(r#"{"error":"bad token"}"#).is_err());
    }

    #[test]
    fn deepgram_pieces_join_into_one_turn_until_speech_final() {
        let mut m = Mapper::new(Provider::Deepgram, &Url::parse("wss://x").unwrap());
        let r = |t: &str, start: f64, dur: f64, is_final: bool, speech_final: bool| {
            format!(r#"{{"type":"Results","start":{start},"duration":{dur},"is_final":{is_final},"speech_final":{speech_final},"channel":{{"alternatives":[{{"transcript":"{t}"}}]}}}}"#)
        };
        assert_eq!(m.on_text(&r("tell me", 1.0, 0.5, false, false)).unwrap(), Some(Turn { text: "tell me".into(), is_final: false, start_ms: 1000, end_ms: 1500 }));
        assert!(!m.on_text(&r("tell me about", 1.0, 0.8, true, false)).unwrap().unwrap().is_final);
        assert_eq!(m.on_text(&r("your", 1.8, 0.3, false, false)).unwrap().unwrap().text, "tell me about your");
        assert_eq!(
            m.on_text(&r("last project", 1.8, 0.7, true, true)).unwrap(),
            Some(Turn { text: "tell me about last project".into(), is_final: true, start_ms: 1000, end_ms: 2500 })
        );
        assert_eq!(m.on_text(&r("", 2.5, 1.0, true, true)).unwrap(), None);
        m.on_text(&r("and why", 4.0, 0.5, true, false)).unwrap();
        assert_eq!(m.on_text(r#"{"type":"UtteranceEnd","last_word_end":4.5}"#).unwrap().unwrap().text, "and why");
        assert_eq!(m.on_text(r#"{"type":"Metadata"}"#).unwrap(), None);
    }

    /// A local ws server that answers like Deepgram: the client streams frames, gets a
    /// final as a segment with the shared seq and the latency marks, and closes on stop.
    #[test]
    fn a_session_streams_frames_and_maps_the_reply_to_a_segment() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/listen", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(s).unwrap_or_else(|_| panic!("server handshake"));
            let mut frames = 0;
            while frames < 2 {
                if let Message::Binary(b) = ws.read().unwrap() {
                    assert_eq!(b.len(), FRAME_SAMPLES * 2);
                    frames += 1;
                }
            }
            let reply = r#"{"type":"Results","start":0.2,"duration":0.6,"is_final":true,"speech_final":true,"channel":{"alternatives":[{"transcript":"why Rust?"}]}}"#;
            ws.send(Message::Text(reply.to_string().into())).unwrap();
            loop {
                match ws.read() {
                    Ok(Message::Text(t)) if t.as_str().contains("CloseStream") => return true,
                    Ok(_) => {}
                    Err(_) => return false,
                }
            }
        });
        let (tx, rx) = sync_channel(FEED_FRAMES);
        tx.send(frame()).unwrap();
        tx.send(frame()).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let seqs = Mutex::new(Seqs::default());
        seqs.lock().unwrap().next(Channel::Them, true); // seq 0 went to the local model earlier
        let got = Arc::new(Mutex::new(Vec::new()));
        let t0 = now_ms() - 10_000;
        let client = {
            let (stop, got) = (stop.clone(), got.clone());
            std::thread::spawn(move || {
                let tok = token(Provider::Deepgram, &url, "k");
                run(Channel::Them, Some(tok), || Err(TokenError::Local), &rx, &stop, &AtomicBool::new(false), t0, &seqs, |_| {}, |s| got.lock().unwrap().push(s))
            })
        };
        let until = Instant::now() + Duration::from_secs(5);
        while got.lock().unwrap().is_empty() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        stop.store(true, Ordering::Relaxed);
        assert!(client.join().unwrap().is_ok());
        assert!(server.join().unwrap(), "the client sent CloseStream on stop");
        let got = got.lock().unwrap();
        assert_eq!(got.len(), 1);
        let s = &got[0];
        assert_eq!((s.seq, s.channel, s.text.as_str(), s.is_final), (1, Channel::Them, "why Rust?", true));
        assert!(s.start_ms >= 10_000 && s.end_ms == s.start_ms + 600, "{} {}", s.start_ms, s.end_ms);
        assert!(s.speech_end_at.unwrap() <= s.final_at.unwrap());
        drop(tx);
    }

    /// End, then the capture worker's last frame (web-6): it goes out before CloseStream,
    /// since the session waits for the feed to close instead of closing at once on stop.
    #[test]
    fn after_stop_the_last_frame_goes_out_before_the_close() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/listen", listener.local_addr().unwrap());
        let (open_tx, open_rx) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(s).unwrap_or_else(|_| panic!("server handshake"));
            open_tx.send(()).unwrap();
            let mut frames = 0;
            loop {
                match ws.read() {
                    Ok(Message::Binary(_)) => frames += 1,
                    Ok(Message::Text(t)) if t.as_str().contains("CloseStream") => return frames,
                    Ok(_) => {}
                    Err(_) => return frames,
                }
            }
        });
        let (tx, rx) = sync_channel(FEED_FRAMES);
        let stop = Arc::new(AtomicBool::new(false));
        let client = {
            let stop = stop.clone();
            std::thread::spawn(move || {
                let tok = token(Provider::Deepgram, &url, "k");
                run(Channel::Them, Some(tok), || Err(TokenError::Local), &rx, &stop, &AtomicBool::new(false), now_ms(), &Mutex::new(Seqs::default()), |_| {}, |_| {})
            })
        };
        open_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(100));
        tx.send(frame()).unwrap();
        drop(tx);
        assert!(client.join().unwrap().is_ok());
        assert_eq!(server.join().unwrap(), 1, "the last frame was sent before CloseStream");
    }

    /// The socket opens before any audio and stays open through silence on KeepAlive (the
    /// macOS tap sends nothing then); only a pause closes it, and resuming opens a new one.
    /// Test times: IDLE_CLOSE 300 ms, KEEPALIVE_EVERY 200 ms.
    #[test]
    fn the_socket_opens_before_audio_stays_open_through_silence_and_closes_on_pause() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/listen", listener.local_addr().unwrap());
        let events = Arc::new(Mutex::new(Vec::<&'static str>::new()));
        let server = {
            let events = events.clone();
            std::thread::spawn(move || {
                for _ in 0..2 {
                    let (s, _) = listener.accept().unwrap();
                    let mut ws = tungstenite::accept(s).unwrap_or_else(|_| panic!("server handshake"));
                    events.lock().unwrap().push("open");
                    loop {
                        let e = match ws.read() {
                            Ok(Message::Binary(_)) => "frame",
                            Ok(Message::Text(t)) if t.as_str().contains("KeepAlive") => "keepalive",
                            Ok(Message::Text(t)) if t.as_str().contains("CloseStream") => "close",
                            Ok(_) => continue,
                            Err(_) => break,
                        };
                        events.lock().unwrap().push(e);
                        if e == "close" {
                            break;
                        }
                    }
                }
            })
        };
        let count = |e: &str| events.lock().unwrap().iter().filter(|x| **x == e).count();
        let wait_for = |e: &str, n: usize| {
            let until = Instant::now() + Duration::from_secs(3);
            while count(e) < n && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        let (tx, rx) = sync_channel(FEED_FRAMES);
        let stop = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let client = {
            let (stop, paused) = (stop.clone(), paused.clone());
            std::thread::spawn(move || {
                let seqs = Mutex::new(Seqs::default());
                let mut asked = 0;
                let r = run(
                    Channel::Them,
                    None,
                    || {
                        asked += 1;
                        Ok(token(Provider::Deepgram, &url, "k"))
                    },
                    &rx,
                    &stop,
                    &paused,
                    0,
                    &seqs,
                    |_| {},
                    |_| {},
                );
                (r, asked)
            })
        };
        wait_for("open", 1);
        assert_eq!((count("open"), count("frame")), (1, 0), "connected before the first frame");
        // 5 IDLE_CLOSEs of silence: KeepAlive only, no close
        std::thread::sleep(Duration::from_millis(1500));
        assert!(count("keepalive") >= 3, "{:?}", events.lock().unwrap());
        assert_eq!((count("open"), count("close")), (1, 0), "silence keeps the socket");
        tx.send(frame()).unwrap();
        wait_for("frame", 1);
        assert_eq!((count("open"), count("frame")), (1, 1), "the first word goes up the open socket");
        paused.store(true, Ordering::Relaxed);
        wait_for("close", 1);
        assert_eq!(count("close"), 1, "a pause closes it");
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(count("open"), 1, "nothing opens while paused");
        paused.store(false, Ordering::Relaxed);
        wait_for("open", 2);
        assert_eq!(count("open"), 2, "resuming opens a new session");
        stop.store(true, Ordering::Relaxed);
        let (r, asked) = client.join().unwrap();
        assert!(r.is_ok(), "a pause close is not a failure");
        assert_eq!(asked, 2, "one fresh token per session");
        server.join().unwrap();
        drop(tx);
    }

    /// A token that fails at the start is retried, not a fallback for the whole meeting.
    #[test]
    fn a_token_that_fails_at_start_is_retried() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}/v1/listen", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut ws = tungstenite::accept(s).unwrap_or_else(|_| panic!("server handshake"));
            while let Ok(m) = ws.read() {
                if matches!(&m, Message::Text(t) if t.as_str().contains("CloseStream")) {
                    break;
                }
            }
        });
        let (tx, rx) = sync_channel(FEED_FRAMES);
        tx.send(frame()).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let provider = Arc::new(Mutex::new(None));
        let client = {
            let (stop, provider) = (stop.clone(), provider.clone());
            std::thread::spawn(move || {
                let seqs = Mutex::new(Seqs::default());
                let mut asked = 0;
                run(
                    Channel::Me,
                    None,
                    || {
                        asked += 1;
                        if asked < MAX_FAILURES { Err(TokenError::Failed("502 timeout".into())) } else { Ok(token(Provider::Deepgram, &url, "k")) }
                    },
                    &rx,
                    &stop,
                    &AtomicBool::new(false),
                    0,
                    &seqs,
                    |p| {
                        if let Ok(p) = p {
                            *provider.lock().unwrap() = Some(p);
                        }
                    },
                    |_| {},
                )
            })
        };
        let until = Instant::now() + Duration::from_secs(6);
        while provider.lock().unwrap().is_none() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        stop.store(true, Ordering::Relaxed);
        assert!(client.join().unwrap().is_ok());
        assert_eq!(*provider.lock().unwrap(), Some(Provider::Deepgram));
        server.join().unwrap();
        drop(tx);
    }

    /// Local only when chosen: the 409 ends the loop at once, and nothing else does.
    #[test]
    fn local_ends_the_loop_only_when_chosen() {
        let stop = AtomicBool::new(false);
        let seqs = Mutex::new(Seqs::default());
        let (tx, rx) = sync_channel(FEED_FRAMES);
        tx.send((0, vec![0u8; 4])).unwrap();
        let r = run(Channel::Me, None, || Err(TokenError::Local), &rx, &stop, &AtomicBool::new(false), 0, &seqs, |_| {}, |_| {});
        assert_eq!(r.unwrap_err(), LOCAL);
    }

    /// An unreachable provider never falls back: after MAX_FAILURES the overlay hears why,
    /// the loop keeps trying with backoff, Retry cuts the wait short, and stop ends it with Ok.
    #[test]
    fn an_unreachable_provider_is_reported_and_retried_never_dropped() {
        let stop = Arc::new(AtomicBool::new(false));
        let asked = Arc::new(Mutex::new(0u32));
        let errors = Arc::new(Mutex::new(Vec::<String>::new()));
        let (tx, rx) = sync_channel(FEED_FRAMES);
        tx.send((0, vec![0u8; 4])).unwrap();
        let client = {
            let (stop, asked, errors) = (stop.clone(), asked.clone(), errors.clone());
            std::thread::spawn(move || {
                let seqs = Mutex::new(Seqs::default());
                run(
                    Channel::Me,
                    None,
                    || {
                        *asked.lock().unwrap() += 1;
                        Ok(token(Provider::Deepgram, "ws://127.0.0.1:1/v1/listen", "k"))
                    },
                    &rx,
                    &stop,
                    &AtomicBool::new(false),
                    0,
                    &seqs,
                    |s| {
                        if let Err(e) = s {
                            errors.lock().unwrap().push(e);
                        }
                    },
                    |_| {},
                )
            })
        };
        // backoff 0.5, 1 and 2 s: the fourth try starts about 3.5 s in
        let until = Instant::now() + Duration::from_secs(8);
        while *asked.lock().unwrap() < MAX_FAILURES + 1 && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(*asked.lock().unwrap(), MAX_FAILURES + 1, "it kept trying after {MAX_FAILURES} failures");
        assert!(errors.lock().unwrap().first().is_some_and(|e| e.contains("deepgram unreachable")), "{:?}", errors.lock().unwrap());
        // the fourth failure waits 4 s; Retry tries again at once
        std::thread::sleep(Duration::from_millis(300));
        retry_now();
        let until = Instant::now() + Duration::from_millis(1500);
        while *asked.lock().unwrap() < MAX_FAILURES + 2 && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(*asked.lock().unwrap(), MAX_FAILURES + 2, "Retry cut the backoff short");
        stop.store(true, Ordering::Relaxed);
        assert!(client.join().unwrap().is_ok(), "stop ends it with Ok, never an error to fall back on");
        drop(tx);
    }
}

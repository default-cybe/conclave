//! The `meeting-up` thread: segments to the hub (MEETING-MODE.md 3.1, 3.5).
//!
//! A bounded outbox of 256 segments. Pushing never waits on the network.
//! When it is full the oldest partial goes first, then the oldest final.
//! Failed posts retry after 0.5, 1, 2, 4, 8 s, then every 8 s. A 409 means the
//! meeting is over on the hub (or another app listens), a 404 that it was
//! deleted: either way the meeting stops.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri::Url;

use super::cloud::{SttToken, TokenError};
use super::wire::{now_ms, AnswerNowInput, Segment, SegmentBatch, MAX_BATCH};

pub const CAPACITY: usize = 256;
/// The hub refuses bodies over 64 KB; stay well under.
const MAX_BATCH_BYTES: usize = 48 * 1024;
pub const POST_TIMEOUT: Duration = Duration::from_secs(2);
/// `stt-token`: above the hub's own 8 s wait on the provider (core/src/meeting/stt.ts TIMEOUT_MS),
/// so a slow provider answers with the hub's reason instead of a timeout here.
pub const TOKEN_TIMEOUT: Duration = Duration::from_secs(10);
/// After the end, how long the last segments keep trying (the overlay waits 20 s per End or Retry).
pub const DRAIN: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct Outbox {
    items: VecDeque<Segment>,
    pub dropped: u32,
}

impl Outbox {
    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn push(&mut self, seg: Segment) {
        // a waiting partial of the same seq is out of date now, whether the new one is a partial or the final
        self.items.retain(|s| s.is_final || s.channel != seg.channel || s.seq != seg.seq);
        self.items.push_back(seg);
        while self.items.len() > CAPACITY {
            let i = self.items.iter().position(|s| !s.is_final).unwrap_or(0);
            self.items.remove(i);
            self.dropped += 1;
        }
    }

    /// The next batch: 1 to 32 segments, under 48 KB of JSON, taken off the front.
    pub fn take_batch(&mut self) -> Vec<Segment> {
        let mut out = Vec::new();
        let mut bytes = 0;
        while let Some(s) = self.items.front() {
            let size = s.text.len() * 2 + 120; // escaped text plus the fields, generously
            if out.len() == MAX_BATCH || (!out.is_empty() && bytes + size > MAX_BATCH_BYTES) {
                break;
            }
            bytes += size;
            out.push(self.items.pop_front().expect("front exists"));
        }
        out
    }

    /// A batch that failed goes back in front, unless something newer replaced it meanwhile.
    pub fn put_back(&mut self, batch: Vec<Segment>) {
        for seg in batch.into_iter().rev() {
            let replaced = !seg.is_final && self.items.iter().any(|s| s.channel == seg.channel && s.seq == seg.seq);
            if !replaced {
                self.items.push_front(seg);
            }
        }
        while self.items.len() > CAPACITY {
            let i = self.items.iter().position(|s| !s.is_final).unwrap_or(0);
            self.items.remove(i);
            self.dropped += 1;
        }
    }
}

/// 0.5, 1, 2, 4, 8 s, then 8 s for ever.
pub fn backoff(failures: u32) -> Duration {
    Duration::from_millis(500u64 << failures.min(4))
}

#[derive(Default)]
pub struct Shared {
    pub outbox: Mutex<Outbox>,
    pub wake: Condvar,
    pub len: AtomicU32,
    pub dropped: AtomicU32,
    pub answer_now: AtomicBool,
    /// The hub refused with 409: the meeting is over for this app.
    pub ended: AtomicBool,
    pub online: AtomicBool,
    /// Ended from the tray: after the last segments go out, end the meeting on the hub too.
    pub end_on_hub: AtomicBool,
    /// `run` returned: what is still in the outbox will not be sent.
    pub finished: AtomicBool,
}

impl Shared {
    pub fn push(&self, seg: Segment) {
        let mut o = self.outbox.lock().unwrap();
        o.push(seg);
        self.publish(&o);
        drop(o);
        self.wake.notify_one();
    }

    pub fn request_answer(&self) {
        self.answer_now.store(true, Ordering::Relaxed);
        self.wake.notify_one();
    }

    fn publish(&self, o: &Outbox) {
        self.len.store(o.len() as u32, Ordering::Relaxed);
        self.dropped.store(o.dropped, Ordering::Relaxed);
    }
}

pub enum Posted {
    Ok,
    /// 409 or 404: stop listening.
    Ended(String),
    /// 400 or 413: this batch can never be accepted; it is dropped.
    Refused(String),
    Retry(String),
}

pub struct Hub {
    pub base: Url,
    pub token: String,
    pub client_id: String,
    pub meeting_id: String,
    pub t0: i64,
    agent: ureq::Agent,
}

impl Hub {
    pub fn new(base: Url, token: String, client_id: String, meeting_id: String, t0: i64) -> Self {
        let agent = ureq::AgentBuilder::new()
            .resolver(crate::hub::Ipv4First)
            .timeout_connect(POST_TIMEOUT)
            .timeout(POST_TIMEOUT)
            .build();
        Hub { base, token, client_id, meeting_id, t0, agent }
    }

    fn url(&self, tail: &str) -> Result<Url, String> {
        self.base.join(&format!("api/meetings/{}/{tail}", self.meeting_id)).map_err(|e| e.to_string())
    }

    fn post(&self, tail: &str, body: serde_json::Value) -> Posted {
        let url = match self.url(tail) {
            Ok(u) => u,
            Err(e) => return Posted::Refused(e),
        };
        let res = self.agent.post(url.as_str()).set("Authorization", &format!("Bearer {}", self.token)).send_json(body);
        match res {
            Ok(_) => Posted::Ok,
            // a deleted meeting answers 404 for ever: retrying would keep the mic on with nowhere to send
            Err(ureq::Error::Status(code @ (404 | 409), r)) => Posted::Ended(format!("{code} {}", r.into_string().unwrap_or_default())),
            Err(ureq::Error::Status(code @ (400 | 413), r)) => Posted::Refused(format!("{code} {}", r.into_string().unwrap_or_default())),
            Err(e) => Posted::Retry(e.to_string()),
        }
    }

    pub fn post_segments(&self, segments: &[Segment]) -> Posted {
        let batch = SegmentBatch { client_id: self.client_id.clone(), t0: self.t0, segments: segments.to_vec(), sent_at: Some(now_ms()) };
        self.post("segments", serde_json::to_value(batch).unwrap_or_default())
    }

    /// `POST .../stt-token`: a short-lived streaming credential for one socket.
    /// 409: the owner chose Local; 412: no key yet (retried). The hub mints it from the
    /// provider, so this waits longer than a segment post.
    pub fn stt_token(&self) -> Result<SttToken, TokenError> {
        let url = self.url("stt-token").map_err(TokenError::Failed)?;
        let res = ureq::AgentBuilder::new()
            .resolver(crate::hub::Ipv4First)
            .timeout(TOKEN_TIMEOUT)
            .build()
            .post(url.as_str())
            .set("Authorization", &format!("Bearer {}", self.token))
            .send_json(serde_json::json!({ "clientId": self.client_id }));
        match res {
            Ok(r) => r.into_json().map_err(|e| TokenError::Failed(format!("unreadable token reply: {e}"))),
            // only "Local was chosen": a missing key (412) or a provider fault (502) is shown and retried
            Err(ureq::Error::Status(409, _)) => Err(TokenError::Local),
            Err(ureq::Error::Status(code, r)) => {
                let body = r.into_string().unwrap_or_default();
                // the hub's {"error": "..."} reads better in the overlay than the raw JSON
                let why = serde_json::from_str::<serde_json::Value>(&body).ok().and_then(|v| v.get("error")?.as_str().map(str::to_string)).unwrap_or(body);
                Err(TokenError::Failed(format!("{code} {why}")))
            }
            Err(e) => Err(TokenError::Failed(e.to_string())),
        }
    }

    /// `POST .../end` (3.1): the hub wraps up. A 409 means it already ends.
    pub fn end(&self) -> Posted {
        self.post("end", serde_json::json!({}))
    }

    pub fn answer_now(&self) -> Posted {
        let body = AnswerNowInput { reason: "hotkey".into(), question: None };
        self.post("answer", serde_json::to_value(body).unwrap_or_default())
    }
}

/// Runs until `stop`, or until the hub says the meeting ended (`shared.ended`).
/// After `stop` it keeps sending, with backoff, until `producing` is false (the speech to text
/// threads pushed their last words) and the outbox is empty, for at most `drain`; then it
/// tries once more to send what is left.
pub fn run(hub: &Hub, shared: &Shared, stop: &AtomicBool, drain: Duration, producing: impl Fn() -> bool) {
    let mut failures = 0u32;
    let mut retry_at: Option<Instant> = None;
    let mut stopped_at: Option<Instant> = None;
    loop {
        if shared.answer_now.swap(false, Ordering::Relaxed) {
            if let Posted::Ended(e) = hub.answer_now() {
                log::info!("meeting: answer now refused: {e}");
            }
        }
        let stopping = stop.load(Ordering::Relaxed);
        if stopping && stopped_at.is_none() {
            stopped_at = Some(Instant::now());
        }
        let gave_up = stopped_at.is_some_and(|t| t.elapsed() >= drain);
        let waiting = retry_at.is_some_and(|t| Instant::now() < t) && !gave_up;
        // read before the outbox: a last push just before a producer ends is then in this batch
        let produced = stopping && (gave_up || !producing());
        let batch = if waiting { Vec::new() } else { shared.outbox.lock().unwrap().take_batch() };
        if batch.is_empty() {
            if produced && !waiting {
                if shared.end_on_hub.load(Ordering::Relaxed) {
                    if let Posted::Retry(e) | Posted::Refused(e) = hub.end() {
                        log::info!("meeting: end on the hub failed: {e}");
                    }
                }
                return;
            }
            let o = shared.outbox.lock().unwrap();
            // a push between take_batch and this lock already notified: only wait when there is still nothing to send
            if o.len() == 0 || waiting {
                let wait = retry_at.map(|t| t.saturating_duration_since(Instant::now())).unwrap_or(Duration::from_millis(500));
                // stopping: a producer that ends pushes nothing, so look again soon
                let wait = if stopping && !waiting { wait.min(Duration::from_millis(50)) } else { wait };
                let _ = shared.wake.wait_timeout(o, wait.max(Duration::from_millis(10))).unwrap();
            }
            continue;
        }
        let posting = Instant::now();
        match hub.post_segments(&batch) {
            Posted::Ok => {
                let now = now_ms();
                // the latency of each final, in the log only (no text): speech end, text back, accepted by the hub
                for s in batch.iter().filter(|s| s.is_final) {
                    if let (Some(end), Some(text)) = (s.speech_end_at, s.final_at) {
                        log::info!(
                            "meeting: {:?}#{} speech end to text {} ms, text to hub {} ms (post {} ms)",
                            s.channel,
                            s.seq,
                            text - end,
                            now - text,
                            posting.elapsed().as_millis()
                        );
                    }
                }
                failures = 0;
                retry_at = None;
                shared.online.store(true, Ordering::Relaxed);
                shared.publish(&shared.outbox.lock().unwrap());
            }
            Posted::Ended(e) => {
                log::info!("meeting: the hub ended the meeting: {e}");
                shared.ended.store(true, Ordering::Relaxed);
                return;
            }
            Posted::Refused(e) => log::warn!("meeting: the hub refused a batch: {e}"),
            Posted::Retry(e) => {
                if failures == 0 {
                    log::warn!("meeting: posting segments failed, retrying: {e}");
                }
                shared.online.store(false, Ordering::Relaxed);
                let mut o = shared.outbox.lock().unwrap();
                o.put_back(batch);
                shared.publish(&o);
                drop(o);
                if gave_up {
                    log::warn!("meeting: {e}; the last segments were not sent");
                    return;
                }
                retry_at = Some(Instant::now() + backoff(failures));
                failures += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meeting::wire::Channel;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;

    fn seg(seq: u64, is_final: bool) -> Segment {
        Segment { seq, channel: Channel::Them, start_ms: 0, end_ms: 1, text: format!("s{seq}"), is_final, speech_end_at: None, final_at: None }
    }

    /// The desktop must outwait the hub's own wait on the provider, or a slow provider looks like a dead hub.
    #[test]
    fn the_token_timeout_is_longer_than_the_hubs_provider_wait() {
        let ts = include_str!("../../../../core/src/meeting/stt.ts");
        let ms: u64 = ts.split("const TIMEOUT_MS = ").nth(1).and_then(|r| r.split(';').next()).and_then(|n| n.trim().replace('_', "").parse().ok()).expect("TIMEOUT_MS in stt.ts");
        assert!(TOKEN_TIMEOUT > Duration::from_millis(ms), "{TOKEN_TIMEOUT:?} vs hub {ms} ms");
    }

    #[test]
    fn backoff_steps() {
        let s: Vec<u64> = (0..7).map(|f| backoff(f).as_millis() as u64).collect();
        assert_eq!(s, [500, 1000, 2000, 4000, 8000, 8000, 8000]);
    }

    #[test]
    fn full_outbox_drops_partials_first_then_oldest_finals() {
        let mut o = Outbox::default();
        o.push(seg(0, false));
        for i in 1..=CAPACITY as u64 {
            o.push(Segment { channel: Channel::Me, ..seg(i, true) });
        }
        assert_eq!(o.len(), CAPACITY);
        assert!(o.items.iter().all(|s| s.is_final));
        o.push(Segment { channel: Channel::Me, ..seg(999, true) });
        assert_eq!(o.items.front().unwrap().seq, 2);
        assert_eq!(o.dropped, 2);
    }

    #[test]
    fn newer_partial_or_final_replaces_a_waiting_partial() {
        let mut o = Outbox::default();
        o.push(seg(3, false));
        o.push(seg(3, false));
        assert_eq!(o.len(), 1);
        o.push(seg(3, true));
        assert_eq!(o.len(), 1);
        assert!(o.items[0].is_final);
        // a failed batch with the old partial does not come back over the final
        o.put_back(vec![seg(3, false)]);
        assert_eq!(o.len(), 1);
    }

    #[test]
    fn batches_are_at_most_32_and_under_the_size_cap() {
        let mut o = Outbox::default();
        for i in 0..40 {
            o.push(seg(i, true));
        }
        assert_eq!(o.take_batch().len(), 32);
        assert_eq!(o.take_batch().len(), 8);
        for i in 0..32 {
            o.push(Segment { text: "x".repeat(2000), ..seg(i, true) });
        }
        let b = o.take_batch();
        assert!(b.len() < 32 && !b.is_empty());
    }

    /// A fake hub on a local port: answers each request with the next status in `codes`
    /// and records the bodies of the requests it answered with 200.
    fn fake_hub(codes: Vec<u16>) -> (Url, Arc<Mutex<Vec<serde_json::Value>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rec = seen.clone();
        std::thread::spawn(move || {
            let mut codes = codes.into_iter();
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut len = 0usize;
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        len = v.trim().parse().unwrap_or(0);
                    }
                    line.clear();
                }
                let mut body = vec![0u8; len];
                reader.read_exact(&mut body).unwrap();
                let code = codes.next().unwrap_or(200);
                if code == 200 {
                    rec.lock().unwrap().push(serde_json::from_slice(&body).unwrap());
                }
                let reply = r#"{"accepted":0,"lastSeq":{"me":-1,"them":-1}}"#;
                let _ = write!(stream, "HTTP/1.1 {code} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}", reply.len());
            }
        });
        (base, seen)
    }

    fn hub(base: Url) -> Hub {
        Hub::new(base, "t".into(), "c1".into(), "mtg_1".into(), 0)
    }

    #[test]
    fn a_500_is_retried_and_replayed_without_duplicates() {
        let (base, seen) = fake_hub(vec![500, 200, 200]);
        let shared = Arc::new(Shared::default());
        let stop = Arc::new(AtomicBool::new(false));
        for i in 0..3 {
            shared.push(seg(i, true));
        }
        let worker = {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::spawn(move || run(&hub(base), &shared, &stop, Duration::ZERO, || false))
        };
        let until = Instant::now() + Duration::from_secs(5);
        while seen.lock().unwrap().is_empty() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        stop.store(true, Ordering::Relaxed);
        shared.wake.notify_one();
        worker.join().unwrap();
        let seen = seen.lock().unwrap();
        let seqs: Vec<u64> = seen.iter().flat_map(|b| b["segments"].as_array().unwrap().iter().map(|s| s["seq"].as_u64().unwrap())).collect();
        assert_eq!(seqs, [0, 1, 2]);
        assert_eq!(seen[0]["clientId"], "c1");
    }

    /// End came before the speech to text thread pushed its last final (web-6): it still goes out.
    #[test]
    fn after_stop_the_last_words_still_go_out() {
        let (base, seen) = fake_hub(vec![]);
        let shared = Arc::new(Shared::default());
        let producing = Arc::new(AtomicBool::new(true));
        let late = {
            let (shared, producing) = (shared.clone(), producing.clone());
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(200));
                shared.push(seg(7, true));
                producing.store(false, Ordering::Relaxed);
            })
        };
        run(&hub(base), &shared, &AtomicBool::new(true), DRAIN, || producing.load(Ordering::Relaxed));
        late.join().unwrap();
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1, "the late final was sent before run returned");
        assert_eq!(seen[0]["segments"][0]["seq"], 7);
    }

    /// A failed post after the end is retried within `drain`, not dropped at once.
    #[test]
    fn after_stop_a_failed_post_is_retried() {
        let (base, seen) = fake_hub(vec![500, 200]);
        let shared = Shared::default();
        shared.push(seg(0, true));
        run(&hub(base), &shared, &AtomicBool::new(true), DRAIN, || false);
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert_eq!(shared.outbox.lock().unwrap().len(), 0);
    }

    #[test]
    fn a_409_ends_the_meeting() {
        let (base, _) = fake_hub(vec![409]);
        let shared = Shared::default();
        shared.push(seg(0, true));
        run(&hub(base), &shared, &AtomicBool::new(false), DRAIN, || false);
        assert!(shared.ended.load(Ordering::Relaxed));
    }

    #[test]
    fn a_404_ends_the_meeting_instead_of_retrying() {
        // the meeting was deleted on the hub
        let (base, _) = fake_hub(vec![404]);
        let shared = Shared::default();
        shared.push(seg(0, true));
        let started = Instant::now();
        run(&hub(base), &shared, &AtomicBool::new(false), DRAIN, || false);
        assert!(shared.ended.load(Ordering::Relaxed));
        assert!(started.elapsed() < Duration::from_secs(2), "no backoff on a 404");
    }

    #[test]
    fn a_hub_that_never_answers_never_blocks_the_producer() {
        // accepts connections, never replies
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        std::thread::spawn(move || {
            let _held: Vec<_> = listener.incoming().take(4).collect();
            std::thread::sleep(Duration::from_secs(30));
        });
        let shared = Arc::new(Shared::default());
        let stop = Arc::new(AtomicBool::new(false));
        let worker = {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::spawn(move || run(&hub(base), &shared, &stop, Duration::ZERO, || false))
        };
        let started = Instant::now();
        for i in 0..1000 {
            shared.push(seg(i, true));
        }
        assert!(started.elapsed() < Duration::from_millis(500), "push waited on the network");
        assert!(shared.len.load(Ordering::Relaxed) as usize <= CAPACITY);
        stop.store(true, Ordering::Relaxed);
        shared.wake.notify_one();
        worker.join().unwrap();
    }
}

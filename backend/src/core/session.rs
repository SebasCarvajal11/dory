use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{header, HeaderValue, Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use walkdir::WalkDir;

use crate::core::exec::data_dir;

pub const SESSION_COOKIE_NAME: &str = "dory_sid";

tokio::task_local! {
    static TASK_SID: String;
}

std::thread_local! {
    static BLOCKING_SID: RefCell<Option<String>> = const { RefCell::new(None) };
}

struct BlockingSidGuard {
    prev: Option<String>,
}

impl Drop for BlockingSidGuard {
    fn drop(&mut self) {
        let prev = self.prev.take();
        BLOCKING_SID.with(|cell| {
            *cell.borrow_mut() = prev;
        });
    }
}

pub fn current_sid() -> Option<String> {
    if let Ok(sid) = TASK_SID.try_with(Clone::clone) {
        return Some(sid);
    }
    BLOCKING_SID.with(|cell| cell.borrow().clone())
}

pub fn spawn_blocking_in_session<F, R>(f: F) -> tokio::task::JoinHandle<R>
where
    F: FnOnce() -> R + Send + 'static,
    R: Send + 'static,
{
    let sid = current_sid();
    tokio::task::spawn_blocking(move || {
        let prev = BLOCKING_SID.with(|cell| cell.borrow_mut().replace(sid.clone().unwrap_or_default()));
        // If there was no session, keep None instead of empty string
        if sid.is_none() {
            BLOCKING_SID.with(|cell| {
                *cell.borrow_mut() = None;
            });
        }
        let _guard = BlockingSidGuard { prev };
        f()
    })
}

pub fn is_valid_sid(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn generate_sid() -> String {
    let mut bytes = [0u8; 16];
    #[cfg(unix)]
    {
        use std::io::Read;
        if let Ok(mut f) = fs::File::open("/dev/urandom") {
            let _ = f.read_exact(&mut bytes);
        }
    }
    #[cfg(not(unix))]
    {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        let t = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let h1 = RandomState::new().build_hasher().finish() ^ (t as u64);
        let h2 = RandomState::new().build_hasher().finish() ^ ((t >> 64) as u64);
        bytes[..8].copy_from_slice(&h1.to_le_bytes());
        bytes[8..].copy_from_slice(&h2.to_le_bytes());
    }
    // Safety net: never return all-zero sid
    if bytes.iter().all(|&b| b == 0) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(1);
        bytes = nanos.to_le_bytes();
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sessions_root_dir() -> PathBuf {
    let p = data_dir().join("sessions");
    let _ = fs::create_dir_all(&p);
    p
}

pub fn session_root_dir(sid: &str) -> PathBuf {
    let p = sessions_root_dir().join(sid);
    let _ = fs::create_dir_all(&p);
    p
}

pub fn ensure_session_dirs(sid: &str) {
    let root = session_root_dir(sid);
    for sub in ["uploads", "exports", "assets", "cache", "projects"] {
        let _ = fs::create_dir_all(root.join(sub));
    }
}

fn touch_last_seen_throttled(sid: &str) {
    static LAST_TOUCH: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let map = LAST_TOUCH.get_or_init(|| Mutex::new(HashMap::new()));
    let now = Instant::now();
    let should_write = if let Ok(mut g) = map.lock() {
        if g.len() > 5_000 {
            g.retain(|_, t| now.duration_since(*t) < Duration::from_secs(600));
        }
        match g.get(sid) {
            Some(prev) if now.duration_since(*prev) < Duration::from_secs(60) => false,
            _ => {
                g.insert(sid.to_string(), now);
                true
            }
        }
    } else {
        false
    };
    if should_write {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = fs::write(session_root_dir(sid).join("_last_seen"), ts.to_string());
    }
}

// ── Limits & Quotas (env-configurable) ──────────────────────────────────────

fn env_u64(name: &str, default_val: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(default_val)
}

pub fn max_upload_bytes() -> u64 {
    env_u64("DORY_MAX_UPLOAD_MB", 500) * 1024 * 1024
}

pub fn max_voiceover_bytes() -> u64 {
    env_u64("DORY_MAX_VOICEOVER_MB", 50) * 1024 * 1024
}

pub fn max_project_bytes() -> u64 {
    env_u64("DORY_MAX_PROJECT_MB", 10) * 1024 * 1024
}

pub fn max_session_bytes() -> u64 {
    env_u64("DORY_MAX_SESSION_MB", 2048) * 1024 * 1024
}

pub fn max_global_bytes() -> u64 {
    env_u64("DORY_MAX_GLOBAL_MB", 12 * 1024) * 1024 * 1024
}

pub fn min_free_disk_bytes() -> u64 {
    env_u64("DORY_MIN_FREE_DISK_MB", 4 * 1024) * 1024 * 1024
}

pub fn session_ttl_secs() -> u64 {
    env_u64("DORY_SESSION_TTL_DAYS", 7) * 86_400
}

pub fn project_ttl_secs() -> u64 {
    let media_days = env_u64("DORY_SESSION_TTL_DAYS", 7);
    let project_days = env_u64("DORY_PROJECT_TTL_DAYS", 30).max(media_days);
    project_days * 86_400
}

pub fn format_session_cookie(sid: &str, max_age_secs: u64, is_https: bool) -> String {
    let secure_flag = if is_https { "; Secure" } else { "" };
    format!(
        "{SESSION_COOKIE_NAME}={sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}{secure_flag}"
    )
}

fn should_refresh_cookie(sid: &str, is_new: bool, path: &str) -> bool {
    if is_new {
        return true;
    }
    // Always skip high-frequency media streaming and SSE so scrubbing stays lightweight
    if path.contains("/media/file") || path.ends_with("/events") || path.ends_with("/health") {
        return false;
    }
    // Always renew when the client bootstraps/returns via /api/session
    if path.ends_with("/session") {
        return true;
    }
    static LAST_REFRESH: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let map = LAST_REFRESH.get_or_init(|| Mutex::new(HashMap::new()));
    let now = Instant::now();
    if let Ok(mut g) = map.lock() {
        if g.len() > 5_000 {
            g.retain(|_, t| now.duration_since(*t) < Duration::from_secs(7200));
        }
        match g.get(sid) {
            Some(prev) if now.duration_since(*prev) < Duration::from_secs(3600) => false,
            _ => {
                g.insert(sid.to_string(), now);
                true
            }
        }
    } else {
        false
    }
}

pub fn dir_size_bytes(path: &Path) -> u64 {
    if !path.is_dir() {
        return 0;
    }
    WalkDir::new(path)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok().map(|m| m.len()))
        .sum()
}

pub fn session_used_bytes(sid: &str) -> u64 {
    dir_size_bytes(&session_root_dir(sid))
}

pub fn global_sessions_used_bytes() -> u64 {
    static CACHE: OnceLock<Mutex<Option<(Instant, u64)>>> = OnceLock::new();
    let cell = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cell.lock() {
        if let Some((at, bytes)) = *g {
            if at.elapsed() < Duration::from_secs(10) {
                return bytes;
            }
        }
    }
    let fresh = dir_size_bytes(&sessions_root_dir());
    if let Ok(mut g) = cell.lock() {
        *g = Some((Instant::now(), fresh));
    }
    fresh
}

/// Returns free disk space (bytes) on the filesystem backing `data_dir()`.
/// Returns `None` if unavailable (e.g., Windows dev box without `df`).
pub fn free_disk_bytes() -> Option<u64> {
    #[cfg(not(windows))]
    {
        let dir = data_dir();
        let out = std::process::Command::new("df")
            .args(["-PB1", &dir.to_string_lossy()])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().nth(1)?;
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            return cols[3].parse::<u64>().ok();
        }
    }
    None
}

pub fn check_storage_budget(sid: &str, incoming_bytes: u64) -> Result<(), (StatusCode, String)> {
    if let Some(free) = free_disk_bytes() {
        let min_free = min_free_disk_bytes();
        if free.saturating_sub(incoming_bytes) < min_free {
            return Err((
                StatusCode::INSUFFICIENT_STORAGE,
                "El servidor tiene poco espacio libre en disco. Intenta liberar exportaciones o espera a la limpieza automática.".to_string(),
            ));
        }
    }
    let ses_used = session_used_bytes(sid);
    let max_ses = max_session_bytes();
    if ses_used.saturating_add(incoming_bytes) > max_ses {
        let mb = max_ses / (1024 * 1024);
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            format!("Límite de tu sesión alcanzado ({mb} MB). Borra archivos o exportaciones en Ajustes → Almacenamiento."),
        ));
    }
    let global_used = global_sessions_used_bytes();
    let max_global = max_global_bytes();
    if global_used.saturating_add(incoming_bytes) > max_global {
        return Err((
            StatusCode::INSUFFICIENT_STORAGE,
            "Se alcanzó la cuota temporal de almacenamiento compartido del servidor. Intenta más tarde.".to_string(),
        ));
    }
    Ok(())
}

/// Non-blocking wrapper for async handlers so `WalkDir` and `df` never starve Tokio workers.
pub async fn check_storage_budget_async(
    sid: String,
    incoming_bytes: u64,
) -> Result<(), (StatusCode, String)> {
    spawn_blocking_in_session(move || check_storage_budget(&sid, incoming_bytes))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
}

// ── Rate Limiter & Concurrency Guards ───────────────────────────────────────

const MAX_RATE_LIMIT_BUCKETS: usize = 10_000;

struct RateBucket {
    window: Duration,
    hits: VecDeque<Instant>,
}

struct RateLimiter {
    buckets: HashMap<String, RateBucket>,
}

impl RateLimiter {
    fn new() -> Self {
        Self {
            buckets: HashMap::new(),
        }
    }

    fn allow(&mut self, key: &str, limit: usize, window: Duration) -> bool {
        self.allow_at(key, limit, window, Instant::now())
    }

    fn allow_at(&mut self, key: &str, limit: usize, window: Duration, now: Instant) -> bool {
        if self.buckets.len() >= MAX_RATE_LIMIT_BUCKETS && !self.buckets.contains_key(key) {
            // Prune each bucket against its OWN window so short-window bursts (e.g. 60s API)
            // never wipe out long-window limits (e.g. 3600s session creation).
            self.buckets.retain(|_, b| {
                while b.hits.front().map(|t| now.duration_since(*t) > b.window).unwrap_or(false) {
                    b.hits.pop_front();
                }
                !b.hits.is_empty()
            });
            // If still at capacity after pruning expired buckets, evict the oldest active entries
            // instead of wiping the entire table (which would let attackers reset all limits).
            if self.buckets.len() >= MAX_RATE_LIMIT_BUCKETS {
                let to_evict = (self.buckets.len() - MAX_RATE_LIMIT_BUCKETS) + 512;
                let mut by_age: Vec<(String, Instant)> = self
                    .buckets
                    .iter()
                    .map(|(k, b)| (k.clone(), b.hits.back().copied().unwrap_or(now)))
                    .collect();
                by_age.sort_by_key(|(_, ts)| *ts);
                for (k, _) in by_age.into_iter().take(to_evict) {
                    self.buckets.remove(&k);
                }
            }
        }
        let b = self.buckets.entry(key.to_string()).or_insert_with(|| RateBucket {
            window,
            hits: VecDeque::new(),
        });
        b.window = window;
        while b.hits.front().map(|t| now.duration_since(*t) > window).unwrap_or(false) {
            b.hits.pop_front();
        }
        if b.hits.len() >= limit {
            return false;
        }
        b.hits.push_back(now);
        true
    }
}

static RATE_LIMITER: OnceLock<Mutex<RateLimiter>> = OnceLock::new();
static UPLOAD_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static PROBE_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static SSE_GLOBAL_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static UPLOAD_PER_IP: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
static UPLOAD_PER_SID: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
static SSE_PER_IP: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
static SSE_PER_SID: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();

fn limiter() -> &'static Mutex<RateLimiter> {
    RATE_LIMITER.get_or_init(|| Mutex::new(RateLimiter::new()))
}

pub fn check_rate_limit(bucket: &str, scope_key: &str, limit: usize, window: Duration) -> bool {
    let key = format!("{bucket}:{scope_key}");
    limiter()
        .lock()
        .map(|mut rl| rl.allow(&key, limit, window))
        .unwrap_or(true)
}

pub struct IpSlotGuard {
    map: &'static Mutex<HashMap<String, usize>>,
    ip: String,
    sid_map: Option<&'static Mutex<HashMap<String, usize>>>,
    sid: Option<String>,
    _global: Option<OwnedSemaphorePermit>,
}

impl Drop for IpSlotGuard {
    fn drop(&mut self) {
        if let Ok(mut g) = self.map.lock() {
            if let Some(c) = g.get_mut(&self.ip) {
                *c = c.saturating_sub(1);
                if *c == 0 {
                    g.remove(&self.ip);
                }
            }
        }
        if let (Some(sm), Some(sid)) = (self.sid_map, self.sid.as_deref()) {
            if let Ok(mut g) = sm.lock() {
                if let Some(c) = g.get_mut(sid) {
                    *c = c.saturating_sub(1);
                    if *c == 0 {
                        g.remove(sid);
                    }
                }
            }
        }
    }
}

pub fn try_acquire_upload_slot(ip: &str) -> Result<IpSlotGuard, (StatusCode, String)> {
    let sem = UPLOAD_SEM.get_or_init(|| Arc::new(Semaphore::new(6)));
    let permit = sem.clone().try_acquire_owned().map_err(|_| {
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Hay varias subidas en curso en el servidor. Espera unos segundos.".to_string(),
        )
    })?;
    let sid = current_sid();
    let sid_map = UPLOAD_PER_SID.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(ref s) = sid {
        if let Ok(mut g) = sid_map.lock() {
            let count = g.entry(s.clone()).or_insert(0);
            if *count >= 2 {
                return Err((
                    StatusCode::TOO_MANY_REQUESTS,
                    "Ya tienes 2 subidas activas simultáneamente.".to_string(),
                ));
            }
            *count += 1;
        }
    }
    let map = UPLOAD_PER_IP.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(mut g) = map.lock() {
        let count = g.entry(ip.to_string()).or_insert(0);
        // Generous per-IP cap so multiple students on shared campus Wi-Fi/NAT can upload together
        if *count >= 6 {
            if let Some(ref s) = sid {
                if let Ok(mut sg) = sid_map.lock() {
                    if let Some(c) = sg.get_mut(s) {
                        *c = c.saturating_sub(1);
                        if *c == 0 { sg.remove(s); }
                    }
                }
            }
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas subidas simultáneas desde tu red. Espera unos segundos.".to_string(),
            ));
        }
        *count += 1;
    }
    Ok(IpSlotGuard {
        map,
        ip: ip.to_string(),
        sid_map: Some(sid_map),
        sid,
        _global: Some(permit),
    })
}

pub fn try_acquire_sse_slot(ip: &str) -> Result<IpSlotGuard, (StatusCode, String)> {
    let sem = SSE_GLOBAL_SEM.get_or_init(|| Arc::new(Semaphore::new(128)));
    let permit = sem.clone().try_acquire_owned().map_err(|_| {
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Demasiadas conexiones de progreso abiertas.".to_string(),
        )
    })?;
    let sid = current_sid();
    let sid_map = SSE_PER_SID.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(ref s) = sid {
        if let Ok(mut g) = sid_map.lock() {
            let count = g.entry(s.clone()).or_insert(0);
            if *count >= 8 {
                return Err((
                    StatusCode::TOO_MANY_REQUESTS,
                    "Demasiadas pestañas conectadas en tu sesión.".to_string(),
                ));
            }
            *count += 1;
        }
    }
    let map = SSE_PER_IP.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(mut g) = map.lock() {
        let count = g.entry(ip.to_string()).or_insert(0);
        // Generous per-IP cap for campus Wi-Fi / shared NAT
        if *count >= 48 {
            if let Some(ref s) = sid {
                if let Ok(mut sg) = sid_map.lock() {
                    if let Some(c) = sg.get_mut(s) {
                        *c = c.saturating_sub(1);
                        if *c == 0 { sg.remove(s); }
                    }
                }
            }
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas pestañas conectadas desde tu red.".to_string(),
            ));
        }
        *count += 1;
    }
    Ok(IpSlotGuard {
        map,
        ip: ip.to_string(),
        sid_map: Some(sid_map),
        sid,
        _global: Some(permit),
    })
}

pub fn try_acquire_probe_permit() -> Result<OwnedSemaphorePermit, (StatusCode, String)> {
    let sem = PROBE_SEM.get_or_init(|| Arc::new(Semaphore::new(4)));
    sem.clone().try_acquire_owned().map_err(|_| {
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Servidor ocupado analizando archivos. Intenta en unos segundos.".to_string(),
        )
    })
}

// ── HTTP Middleware ─────────────────────────────────────────────────────────

fn trust_proxy_headers() -> bool {
    std::env::var("DORY_TRUST_PROXY")
        .ok()
        .map(|s| matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

fn is_valid_ip_str(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.parse::<std::net::IpAddr>().is_ok()
}

pub fn extract_client_ip(headers: &axum::http::HeaderMap, peer_ip: Option<std::net::IpAddr>) -> String {
    let from_loopback = peer_ip.map(|ip| ip.is_loopback()).unwrap_or(false);
    if trust_proxy_headers() || from_loopback {
        // Prefer the rightmost valid IP appended by the reverse proxy in X-Forwarded-For,
        // never the client-spoofable leftmost entry.
        if let Some(fwd) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').rev().map(str::trim).find(|p| is_valid_ip_str(p)))
        {
            return fwd.to_string();
        }
        // Only fall back to X-Real-IP when X-Forwarded-For is absent and the peer is trusted.
        // Nginx proxy config should overwrite X-Real-IP with $remote_addr.
        if let Some(real) = headers
            .get("x-real-ip")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| is_valid_ip_str(s))
        {
            return real.to_string();
        }
    }
    peer_ip.map(|ip| ip.to_string()).unwrap_or_else(|| "unknown".to_string())
}

fn extract_sid_cookie(headers: &axum::http::HeaderMap) -> Option<String> {
    let cookie_hdr = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie_hdr.split(';') {
        let kv = part.trim();
        if let Some(val) = kv.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
            let trimmed = val.trim();
            if is_valid_sid(trimmed) {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub fn is_https_request(headers: &axum::http::HeaderMap, peer_ip: Option<std::net::IpAddr>) -> bool {
    let from_loopback = peer_ip.map(|ip| ip.is_loopback()).unwrap_or(false);
    if !(trust_proxy_headers() || from_loopback) {
        return false;
    }
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next_back())
        .map(|s| s.trim().eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

/// Applies baseline security headers to every HTTP response (including static assets and index.html).
pub async fn security_headers_middleware(req: Request<Body>, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let mut resp = next.run(req).await;
    let h = resp.headers_mut();
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN"));
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    h.insert(
        header::HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(self), microphone=(self), geolocation=()"),
    );
    if !h.contains_key(header::CACHE_CONTROL) {
        let is_html = h
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.starts_with("text/html"))
            .unwrap_or(false);
        if is_html {
            h.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache, must-revalidate"),
            );
        } else if path.starts_with("/assets/") {
            h.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
        }
    }
    resp
}

pub async fn session_middleware(mut req: Request<Body>, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let peer_ip = req
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|ci| ci.0.ip());
    let ip = extract_client_ip(req.headers(), peer_ip);

    // Resolve or mint session cookie first (skip minting for /health probes)
    let existing = extract_sid_cookie(req.headers());
    let (sid, is_new) = if let Some(s) = existing {
        (s, false)
    } else if path.ends_with("/health") {
        return next.run(req).await;
    } else {
        // Generous per-IP limit (120/hr) so a full classroom behind campus Wi-Fi NAT can onboard cleanly
        if !check_rate_limit("new_session_ip", &ip, 120, Duration::from_secs(3600)) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Se crearon demasiadas sesiones desde tu red. Intenta más tarde.",
            )
                .into_response();
        }
        (generate_sid(), true)
    };

    // Dual-layer rate limiting: per-session limit + generous per-IP ceiling for campus Wi-Fi / NAT
    if path.ends_with("/health") {
        // Health check stays unrestricted for Docker healthchecks
    } else if path.contains("/media/file") {
        if !check_rate_limit("media_file_sid", &sid, 600, Duration::from_secs(60))
            || !check_rate_limit("media_file_ip", &ip, 2400, Duration::from_secs(60))
        {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas solicitudes de archivo. Espera un momento.",
            )
                .into_response();
        }
    } else if path.contains("/media/upload/chunk") {
        // Chunked uploads send multiple small parts for a single large file
        if !check_rate_limit("upload_chunk_sid", &sid, 300, Duration::from_secs(60))
            || !check_rate_limit("upload_chunk_ip", &ip, 1200, Duration::from_secs(60))
        {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Límite de fragmentos por minuto alcanzado. Espera unos segundos.",
            )
                .into_response();
        }
    } else if path.contains("/media/upload") || path.contains("/media/voiceover") {
        if !check_rate_limit("upload_sid", &sid, 20, Duration::from_secs(60))
            || !check_rate_limit("upload_ip", &ip, 80, Duration::from_secs(60))
        {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Límite de subidas por minuto alcanzado. Espera unos segundos.",
            )
                .into_response();
        }
    } else if !path.ends_with("/events") {
        if !check_rate_limit("api_sid", &sid, 240, Duration::from_secs(60))
            || !check_rate_limit("api_ip", &ip, 1200, Duration::from_secs(60))
        {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas solicitudes. Espera un momento.",
            )
                .into_response();
        }
    }

    ensure_session_dirs(&sid);
    touch_last_seen_throttled(&sid);

    let is_https = is_https_request(req.headers(), peer_ip);
    req.extensions_mut().insert(ClientIp(ip));

    let mut resp = TASK_SID.scope(sid.clone(), next.run(req)).await;
    if should_refresh_cookie(&sid, is_new, &path) {
        let cookie = format_session_cookie(&sid, session_ttl_secs(), is_https);
        if let Ok(hv) = HeaderValue::from_str(&cookie) {
            resp.headers_mut().append(header::SET_COOKIE, hv);
        }
    }
    resp
}

#[derive(Clone, Debug)]
pub struct ClientIp(pub String);

// ── Background TTL Janitor ──────────────────────────────────────────────────

fn is_older_than(path: &Path, min_age_secs: u64) -> bool {
    let Ok(mtime) = fs::metadata(path).and_then(|m| m.modified()) else {
        return false;
    };
    mtime
        .elapsed()
        .map(|d| d.as_secs() >= min_age_secs)
        .unwrap_or(false)
}

/// Removes orphaned temporary files across all sessions.
/// When `min_age_secs == 0` (server boot), clears all temp leftovers immediately.
/// During periodic janitor sweeps, passes `min_age_secs = 7200` so in-flight jobs are never interrupted.
pub fn cleanup_orphan_temps_older_than(root_sessions: &Path, min_age_secs: u64) {
    let Ok(entries) = fs::read_dir(root_sessions) else {
        return;
    };
    let should_remove = |p: &Path| min_age_secs == 0 || is_older_than(p, min_age_secs);
    for e in entries.filter_map(Result::ok) {
        let ses = e.path();
        let cache = ses.join("cache");
        if let Ok(files) = fs::read_dir(&cache) {
            for f in files.filter_map(Result::ok) {
                let fp = f.path();
                let name = f.file_name().to_string_lossy().to_string();
                let is_temp = name.starts_with("sub_tmp_")
                    || name.starts_with("sub_batch_")
                    || (name.starts_with("sub_") && name.ends_with(".ass"))
                    || (name.starts_with("chapters_") && name.ends_with(".ffmeta"))
                    || name.starts_with("voice_")
                    || name.starts_with("ffmpeg2pass-")
                    || name.ends_with(".tmp");
                if fp.is_file() && is_temp && should_remove(&fp) {
                    let _ = fs::remove_file(fp);
                }
            }
        }
        let proxies = cache.join("proxies");
        if let Ok(files) = fs::read_dir(&proxies) {
            for f in files.filter_map(Result::ok) {
                let fp = f.path();
                let name = f.file_name().to_string_lossy().to_string();
                if fp.is_file() && name.ends_with(".tmp") && should_remove(&fp) {
                    let _ = fs::remove_file(fp);
                }
            }
        }
        let tmp_filters = ses.join("tmp_filters");
        if let Ok(files) = fs::read_dir(&tmp_filters) {
            for f in files.filter_map(Result::ok) {
                let fp = f.path();
                if fp.is_file() && should_remove(&fp) {
                    let _ = fs::remove_file(fp);
                }
            }
        }
        let uploads = ses.join("uploads");
        if let Ok(files) = fs::read_dir(&uploads) {
            for f in files.filter_map(Result::ok) {
                let fp = f.path();
                let name = f.file_name().to_string_lossy().to_string();
                if fp.is_file() && (name.ends_with(".part") || name.ends_with(".tmp")) && should_remove(&fp) {
                    let _ = fs::remove_file(fp);
                }
            }
        }
        let chunks = ses.join("uploads").join(".chunks");
        if let Ok(dirs) = fs::read_dir(&chunks) {
            for d in dirs.filter_map(Result::ok) {
                let dp = d.path();
                if dp.is_dir() && (min_age_secs == 0 || is_older_than(&dp, min_age_secs.max(3600))) {
                    let _ = fs::remove_dir_all(dp);
                }
            }
        }
        let projects = ses.join("projects");
        if let Ok(files) = fs::read_dir(&projects) {
            for f in files.filter_map(Result::ok) {
                let fp = f.path();
                let name = f.file_name().to_string_lossy().to_string();
                if fp.is_file() && name.ends_with(".tmp") && should_remove(&fp) {
                    let _ = fs::remove_file(fp);
                }
            }
        }
    }
}

pub fn cleanup_orphan_temps() {
    cleanup_orphan_temps_older_than(&sessions_root_dir(), 0);
}

fn prune_stale_proxies(proxies_dir: &Path, now: u64, proxy_ttl: u64) {
    let Ok(entries) = fs::read_dir(proxies_dir) else {
        return;
    };
    for e in entries.filter_map(Result::ok) {
        let sp = e.path();
        if !sp.is_file() {
            continue;
        }
        let mtime = fs::metadata(&sp)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(now);
        if now.saturating_sub(mtime) > proxy_ttl {
            let _ = fs::remove_file(&sp);
        }
    }
}

fn clear_cache_preserving_proxies(cache: &Path, now: u64, proxy_ttl: u64) -> bool {
    let Ok(entries) = fs::read_dir(cache) else {
        return false;
    };
    let mut removed_any = false;
    for e in entries.filter_map(Result::ok) {
        let p = e.path();
        if p.is_dir() && p.file_name().and_then(|n| n.to_str()) == Some("proxies") {
            prune_stale_proxies(&p, now, proxy_ttl);
            continue;
        }
        let ok = if p.is_dir() {
            fs::remove_dir_all(&p).is_ok()
        } else {
            fs::remove_file(&p).is_ok()
        };
        if ok {
            removed_any = true;
        }
    }
    removed_any
}

fn dir_has_saved_projects(dir: &Path) -> bool {
    let projects = dir.join("projects");
    let Ok(entries) = fs::read_dir(projects) else {
        return false;
    };
    entries.filter_map(Result::ok).any(|e| {
        let p = e.path();
        if !p.is_file() {
            return false;
        }
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        !name.eq_ignore_ascii_case("_recents.json") && !name.ends_with(".tmp")
    })
}

/// Retention policy: after `DORY_SESSION_TTL_DAYS` (default 7d) without activity,
/// heavy session folders (`uploads/`, `exports/`, `assets/`, `cache/`) are pruned to save disk.
/// Project files (`projects/*.dory.json`) are kept up to `DORY_PROJECT_TTL_DAYS` (default 30d)
/// so students can reopen timelines and relink local media; generated assets in `assets/`
/// (voiceovers, bg masks, freeze frames, SFX) follow the 7d media window and should be backed up
/// or regenerated if inactive for more than 7 days.
fn clear_heavy_media_dirs(dir: &Path) -> bool {
    let mut removed_any = false;
    for sub in ["uploads", "exports", "assets", "cache"] {
        let p = dir.join(sub);
        if p.is_dir() && fs::remove_dir_all(&p).is_ok() {
            removed_any = true;
        }
    }
    removed_any
}

#[derive(Debug, PartialEq, Eq)]
enum SweepAction {
    None,
    PrunedCache,
    PrunedHeavyMedia,
    RemovedSession,
}

fn sweep_single_session_dir(
    dir: &Path,
    now: u64,
    media_ttl: u64,
    project_ttl: u64,
    cache_ttl: u64,
    proxy_ttl: u64,
) -> SweepAction {
    let last_seen = fs::read_to_string(dir.join("_last_seen"))
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .or_else(|| {
            fs::metadata(dir)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
        })
        .unwrap_or(now);

    let age = now.saturating_sub(last_seen);
    if age > project_ttl {
        if fs::remove_dir_all(dir).is_ok() {
            return SweepAction::RemovedSession;
        }
        return SweepAction::None;
    }
    if age > media_ttl {
        if dir_has_saved_projects(dir) {
            if clear_heavy_media_dirs(dir) {
                return SweepAction::PrunedHeavyMedia;
            }
            return SweepAction::None;
        }
        if fs::remove_dir_all(dir).is_ok() {
            return SweepAction::RemovedSession;
        }
        return SweepAction::None;
    }
    if age > cache_ttl {
        let cache = dir.join("cache");
        if cache.is_dir() && clear_cache_preserving_proxies(&cache, now, proxy_ttl) {
            return SweepAction::PrunedCache;
        }
        return SweepAction::None;
    }
    // Keep active session proxies up to 14 days
    let proxies = dir.join("cache").join("proxies");
    if proxies.is_dir() {
        prune_stale_proxies(&proxies, now, proxy_ttl);
    }
    SweepAction::None
}

pub fn sweep_stale_sessions() {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let media_ttl = session_ttl_secs();
    let project_ttl = project_ttl_secs();
    let cache_ttl = 24 * 3600u64;
    let proxy_ttl = 14 * 24 * 3600u64;
    let mut removed_sessions = 0u32;
    let mut pruned_heavy_media = 0u32;
    let mut cleared_caches = 0u32;

    let Ok(entries) = fs::read_dir(sessions_root_dir()) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let sid = entry.file_name().to_string_lossy().to_string();
        if !is_valid_sid(&sid) {
            continue;
        }
        match sweep_single_session_dir(&dir, now, media_ttl, project_ttl, cache_ttl, proxy_ttl) {
            SweepAction::RemovedSession => removed_sessions += 1,
            SweepAction::PrunedHeavyMedia => pruned_heavy_media += 1,
            SweepAction::PrunedCache => cleared_caches += 1,
            SweepAction::None => {}
        }
    }
    if removed_sessions > 0 || pruned_heavy_media > 0 || cleared_caches > 0 {
        tracing::info!(
            removed_sessions,
            pruned_heavy_media,
            cleared_caches,
            "DORY session janitor sweep completed"
        );
    }
}

pub fn spawn_janitor() {
    cleanup_orphan_temps();
    sweep_stale_sessions();
    tokio::spawn(async {
        let mut interval = tokio::time::interval(Duration::from_secs(1800));
        interval.tick().await; // skip immediate first tick
        loop {
            interval.tick().await;
            let _ = tokio::task::spawn_blocking(|| {
                cleanup_orphan_temps_older_than(&sessions_root_dir(), 7200);
                sweep_stale_sessions();
            })
            .await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clear_cache_keeps_fresh_proxies_and_prunes_stale() {
        let base = std::env::temp_dir().join(format!(
            "dory_cache_test_{}_{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let proxies = base.join("proxies");
        let filmstrip = base.join("0123456789abcdef");
        fs::create_dir_all(&proxies).unwrap();
        fs::create_dir_all(&filmstrip).unwrap();
        let fresh_proxy = proxies.join("px_fresh.mp4");
        let stale_temp = base.join("sub_tmp_old.ass");
        let strip_file = filmstrip.join("thumb_001.jpg");
        fs::write(&fresh_proxy, b"proxydata").unwrap();
        fs::write(&stale_temp, b"ass").unwrap();
        fs::write(&strip_file, b"jpg").unwrap();

        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let removed = clear_cache_preserving_proxies(&base, now, 14 * 24 * 3600);
        assert!(removed);
        assert!(fresh_proxy.is_file(), "fresh proxy must survive 24h cache clear");
        assert!(!stale_temp.exists(), "temp file must be deleted");
        assert!(!filmstrip.exists(), "non-proxy cache dir must be deleted");

        // Now simulate proxy older than 14 days by moving `now` forward 15 days
        prune_stale_proxies(&proxies, now + 15 * 24 * 3600, 14 * 24 * 3600);
        assert!(!fresh_proxy.exists(), "stale proxy >14d must be pruned");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn session_cookie_aligns_max_age_and_flags() {
        let sid = "0123456789abcdef0123456789abcdef";
        let http_cookie = format_session_cookie(sid, 7 * 86_400, false);
        assert!(http_cookie.contains("dory_sid=0123456789abcdef0123456789abcdef"));
        assert!(http_cookie.contains("Max-Age=604800"));
        assert!(http_cookie.contains("HttpOnly"));
        assert!(http_cookie.contains("SameSite=Lax"));
        assert!(!http_cookie.contains("; Secure"));

        let https_cookie = format_session_cookie(sid, 7 * 86_400, true);
        assert!(https_cookie.ends_with("; Secure"));
    }

    #[test]
    fn should_refresh_cookie_behavior() {
        let sid = "fedcba9876543210fedcba9876543210";
        assert!(should_refresh_cookie(sid, true, "/api/media/file"));
        assert!(should_refresh_cookie(sid, false, "/api/session"));
        assert!(!should_refresh_cookie(sid, false, "/api/media/file"));
        assert!(!should_refresh_cookie(sid, false, "/api/events"));
        assert!(!should_refresh_cookie(sid, false, "/api/health"));
        // First non-streaming call refreshes; immediate second call is throttled
        assert!(should_refresh_cookie(sid, false, "/api/studio/projects/recents"));
        assert!(!should_refresh_cookie(sid, false, "/api/studio/projects/recents"));
    }

    #[test]
    fn sweep_separates_media_and_project_retention() {
        let base = std::env::temp_dir().join(format!(
            "dory_retention_test_{}_{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let make_session = |name: &str, age_secs: u64, with_project: bool| {
            let dir = base.join(name);
            for sub in ["uploads", "exports", "assets", "cache", "projects"] {
                fs::create_dir_all(dir.join(sub)).unwrap();
            }
            fs::write(dir.join("uploads/big.mp4"), b"video").unwrap();
            fs::write(dir.join("exports/out.mp4"), b"export").unwrap();
            fs::write(dir.join("cache/tmp.bin"), b"tmp").unwrap();
            if with_project {
                fs::write(dir.join("projects/_autosave.dory.json"), b"{\"clips\":[]}").unwrap();
            }
            let now = 2_000_000_000u64;
            fs::write(dir.join("_last_seen"), (now - age_secs).to_string()).unwrap();
            (dir, now)
        };

        let media_ttl = 7 * 86_400;
        let project_ttl = 30 * 86_400;
        let cache_ttl = 86_400;
        let proxy_ttl = 14 * 86_400;

        // 1. Active session (1h old): untouched
        let (s_active, now) = make_session("active", 3600, true);
        assert_eq!(
            sweep_single_session_dir(&s_active, now, media_ttl, project_ttl, cache_ttl, proxy_ttl),
            SweepAction::None
        );
        assert!(s_active.join("uploads/big.mp4").is_file());
        assert!(s_active.join("projects/_autosave.dory.json").is_file());

        // 2. Media-expired session WITH project (10d old): heavy dirs deleted, project kept!
        let (s_proj, now) = make_session("expired_with_proj", 10 * 86_400, true);
        assert_eq!(
            sweep_single_session_dir(&s_proj, now, media_ttl, project_ttl, cache_ttl, proxy_ttl),
            SweepAction::PrunedHeavyMedia
        );
        assert!(!s_proj.join("uploads").exists());
        assert!(!s_proj.join("exports").exists());
        assert!(!s_proj.join("assets").exists());
        assert!(!s_proj.join("cache").exists());
        assert!(s_proj.join("projects/_autosave.dory.json").is_file());
        assert!(s_proj.join("_last_seen").is_file());

        // 3. Media-expired session WITHOUT project (10d old): fully removed
        let (s_empty, now) = make_session("expired_no_proj", 10 * 86_400, false);
        assert_eq!(
            sweep_single_session_dir(&s_empty, now, media_ttl, project_ttl, cache_ttl, proxy_ttl),
            SweepAction::RemovedSession
        );
        assert!(!s_empty.exists());

        // 4. Fully expired session (>30d) even WITH project: fully removed
        let (s_old, now) = make_session("expired_old_proj", 35 * 86_400, true);
        assert_eq!(
            sweep_single_session_dir(&s_old, now, media_ttl, project_ttl, cache_ttl, proxy_ttl),
            SweepAction::RemovedSession
        );
        assert!(!s_old.exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rate_limiter_evicts_oldest_instead_of_clearing_all() {
        let mut rl = RateLimiter::new();
        let t0 = Instant::now();
        let win = Duration::from_secs(60);
        // Fill past MAX_RATE_LIMIT_BUCKETS with active keys
        for i in 0..MAX_RATE_LIMIT_BUCKETS {
            assert!(rl.allow_at(&format!("k_{i}"), 5, win, t0));
        }
        // Hit a recent key at t0 + 10s so it's strictly newer than oldest keys
        let t1 = t0 + Duration::from_secs(10);
        assert!(rl.allow_at("vip_recent", 2, win, t1));
        assert!(rl.allow_at("vip_recent", 2, win, t1));
        // Triggers eviction (not full clear)
        assert!(rl.allow_at("newcomer", 2, win, t1));
        assert!(rl.buckets.len() < MAX_RATE_LIMIT_BUCKETS);
        assert!(rl.buckets.len() > 8_000, "must NOT blindly clear all buckets");
        // Recent key must STILL be rate-limited!
        assert!(!rl.allow_at("vip_recent", 2, win, t1));
    }

    #[test]
    fn extract_ip_prefers_rightmost_xff_over_x_real_ip() {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-real-ip", HeaderValue::from_static("1.2.3.4"));
        h.insert("x-forwarded-for", HeaderValue::from_static("9.9.9.9, 203.0.113.7"));
        let loopback = Some("127.0.0.1".parse().unwrap());
        assert_eq!(extract_client_ip(&h, loopback), "203.0.113.7");

        h.remove("x-forwarded-for");
        assert_eq!(extract_client_ip(&h, loopback), "1.2.3.4");

        // Untrusted remote peer without DORY_TRUST_PROXY ignores spoofed headers
        let public_peer = Some("198.51.100.5".parse().unwrap());
        if !trust_proxy_headers() {
            assert_eq!(extract_client_ip(&h, public_peer), "198.51.100.5");
        }
    }

    #[test]
    fn is_https_respects_trusted_proxy_flag() {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        let loopback = Some("127.0.0.1".parse().unwrap());
        let public_peer = Some("198.51.100.5".parse().unwrap());
        assert!(is_https_request(&h, loopback));
        if !trust_proxy_headers() {
            assert!(!is_https_request(&h, public_peer));
        }
    }

    #[test]
    fn cleanup_orphan_temps_removes_all_expected_artifacts() {
        let base = std::env::temp_dir().join(format!(
            "dory_orphan_test_{}_{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let sid = "0123456789abcdef0123456789abcdef";
        let ses = base.join(sid);
        fs::create_dir_all(ses.join("cache/proxies")).unwrap();
        fs::create_dir_all(ses.join("tmp_filters")).unwrap();
        fs::create_dir_all(ses.join("uploads/.chunks/u1")).unwrap();
        fs::create_dir_all(ses.join("projects")).unwrap();

        let to_remove = [
            ses.join("cache/sub_123.ass"),
            ses.join("cache/chapters_123.ffmeta"),
            ses.join("cache/voice_123.webm"),
            ses.join("cache/ffmpeg2pass-0.log.mbtree"),
            ses.join("cache/proxies/px_abc.mp4.tmp"),
            ses.join("tmp_filters/dory_filter_1.ass"),
            ses.join("uploads/.upload_1.mp4.part"),
            ses.join("projects/_autosave.dory.json.1.tmp"),
        ];
        let to_keep = [
            ses.join("cache/proxies/px_valid.mp4"),
            ses.join("projects/myproj.dory.json"),
            ses.join("uploads/real.mp4"),
        ];
        for p in to_remove.iter().chain(to_keep.iter()) {
            fs::write(p, b"data").unwrap();
        }
        cleanup_orphan_temps_older_than(&base, 0);
        for p in &to_remove {
            assert!(!p.exists(), "should remove temp {}", p.display());
        }
        for p in &to_keep {
            assert!(p.exists(), "should keep real file {}", p.display());
        }
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rate_limiter_preserves_long_window_buckets_on_short_window_prune() {
        let mut rl = RateLimiter::new();
        let t0 = Instant::now();
        assert!(rl.allow_at("new_session_ip:1.2.3.4", 1, Duration::from_secs(3600), t0));
        // Fill table to MAX_RATE_LIMIT_BUCKETS with expired 60s API buckets at t0
        for i in 0..MAX_RATE_LIMIT_BUCKETS {
            assert!(rl.allow_at(&format!("api_sid:s{i}"), 5, Duration::from_secs(60), t0));
        }
        // Trigger prune at t1 = t0 + 120s with a 60s window:
        // expired 60s buckets are removed, while the 3600s bucket must stay active.
        let t1 = t0 + Duration::from_secs(120);
        assert!(rl.allow_at("api_sid:trigger", 5, Duration::from_secs(60), t1));
        assert!(!rl.allow_at("new_session_ip:1.2.3.4", 1, Duration::from_secs(3600), t1));
    }
}

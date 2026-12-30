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
    dir_size_bytes(&sessions_root_dir())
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

struct RateLimiter {
    buckets: HashMap<String, VecDeque<Instant>>,
}

impl RateLimiter {
    fn new() -> Self {
        Self {
            buckets: HashMap::new(),
        }
    }

    fn allow(&mut self, key: &str, limit: usize, window: Duration) -> bool {
        let now = Instant::now();
        if self.buckets.len() > 10_000 {
            self.buckets.retain(|_, q| {
                while q.front().map(|t| now.duration_since(*t) > window).unwrap_or(false) {
                    q.pop_front();
                }
                !q.is_empty()
            });
            if self.buckets.len() > 10_000 {
                self.buckets.clear();
            }
        }
        let q = self.buckets.entry(key.to_string()).or_default();
        while q.front().map(|t| now.duration_since(*t) > window).unwrap_or(false) {
            q.pop_front();
        }
        if q.len() >= limit {
            return false;
        }
        q.push_back(now);
        true
    }
}

static RATE_LIMITER: OnceLock<Mutex<RateLimiter>> = OnceLock::new();
static UPLOAD_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static PROBE_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static SSE_GLOBAL_SEM: OnceLock<Arc<Semaphore>> = OnceLock::new();
static UPLOAD_PER_IP: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
static SSE_PER_IP: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();

fn limiter() -> &'static Mutex<RateLimiter> {
    RATE_LIMITER.get_or_init(|| Mutex::new(RateLimiter::new()))
}

pub fn check_rate_limit(bucket: &str, ip: &str, limit: usize, window: Duration) -> bool {
    let key = format!("{bucket}:{ip}");
    limiter()
        .lock()
        .map(|mut rl| rl.allow(&key, limit, window))
        .unwrap_or(true)
}

pub struct IpSlotGuard {
    map: &'static Mutex<HashMap<String, usize>>,
    ip: String,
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
    }
}

pub fn try_acquire_upload_slot(ip: &str) -> Result<IpSlotGuard, (StatusCode, String)> {
    let sem = UPLOAD_SEM.get_or_init(|| Arc::new(Semaphore::new(4)));
    let permit = sem.clone().try_acquire_owned().map_err(|_| {
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Hay varias subidas en curso en el servidor. Espera unos segundos.".to_string(),
        )
    })?;
    let map = UPLOAD_PER_IP.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(mut g) = map.lock() {
        let count = g.entry(ip.to_string()).or_insert(0);
        if *count >= 2 {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "Ya tienes 2 subidas activas simultáneamente.".to_string(),
            ));
        }
        *count += 1;
    }
    Ok(IpSlotGuard {
        map,
        ip: ip.to_string(),
        _global: Some(permit),
    })
}

pub fn try_acquire_sse_slot(ip: &str) -> Result<IpSlotGuard, (StatusCode, String)> {
    let sem = SSE_GLOBAL_SEM.get_or_init(|| Arc::new(Semaphore::new(64)));
    let permit = sem.clone().try_acquire_owned().map_err(|_| {
        (
            StatusCode::TOO_MANY_REQUESTS,
            "Demasiadas conexiones de progreso abiertas.".to_string(),
        )
    })?;
    let map = SSE_PER_IP.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(mut g) = map.lock() {
        let count = g.entry(ip.to_string()).or_insert(0);
        if *count >= 8 {
            return Err((
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas pestañas conectadas desde tu IP.".to_string(),
            ));
        }
        *count += 1;
    }
    Ok(IpSlotGuard {
        map,
        ip: ip.to_string(),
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
        if let Some(real) = headers
            .get("x-real-ip")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| is_valid_ip_str(s))
        {
            return real.to_string();
        }
        // Use the rightmost valid IP appended by the reverse proxy rather than the
        // client-spoofable leftmost entry in X-Forwarded-For.
        if let Some(fwd) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').rev().map(str::trim).find(|p| is_valid_ip_str(p)))
        {
            return fwd.to_string();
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

fn is_https_request(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

pub async fn session_middleware(mut req: Request<Body>, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let peer_ip = req
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|ci| ci.0.ip());
    let ip = extract_client_ip(req.headers(), peer_ip);

    // Rate limiting per route category
    if path.ends_with("/health") {
        // Health check stays unrestricted for Docker healthchecks
    } else if path.contains("/media/file") {
        if !check_rate_limit("media_file", &ip, 600, Duration::from_secs(60)) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas solicitudes de archivo. Espera un momento.",
            )
                .into_response();
        }
    } else if path.contains("/media/upload") || path.contains("/media/voiceover") {
        if !check_rate_limit("upload", &ip, 20, Duration::from_secs(60)) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Límite de subidas por minuto alcanzado. Espera unos segundos.",
            )
                .into_response();
        }
    } else if !path.ends_with("/events") {
        if !check_rate_limit("api", &ip, 240, Duration::from_secs(60)) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Demasiadas solicitudes. Espera un momento.",
            )
                .into_response();
        }
    }

    // Resolve or mint session cookie (skip minting for /health probes)
    let existing = extract_sid_cookie(req.headers());
    let (sid, is_new) = if let Some(s) = existing {
        (s, false)
    } else if path.ends_with("/health") {
        return next.run(req).await;
    } else {
        if !check_rate_limit("new_session", &ip, 30, Duration::from_secs(3600)) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                "Se crearon demasiadas sesiones desde tu IP. Intenta más tarde.",
            )
                .into_response();
        }
        (generate_sid(), true)
    };

    ensure_session_dirs(&sid);
    touch_last_seen_throttled(&sid);

    let is_https = is_https_request(req.headers());
    req.extensions_mut().insert(ClientIp(ip));

    let mut resp = TASK_SID.scope(sid.clone(), next.run(req)).await;
    if should_refresh_cookie(&sid, is_new, &path) {
        let cookie = format_session_cookie(&sid, session_ttl_secs(), is_https);
        if let Ok(hv) = HeaderValue::from_str(&cookie) {
            resp.headers_mut().append(header::SET_COOKIE, hv);
        }
    }
    resp.headers_mut()
        .insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    resp
}

#[derive(Clone, Debug)]
pub struct ClientIp(pub String);

// ── Background TTL Janitor ──────────────────────────────────────────────────

pub fn cleanup_orphan_temps() {
    let sessions_dir = sessions_root_dir();
    if let Ok(entries) = fs::read_dir(&sessions_dir) {
        for e in entries.filter_map(Result::ok) {
            let cache = e.path().join("cache");
            if let Ok(files) = fs::read_dir(&cache) {
                for f in files.filter_map(Result::ok) {
                    let name = f.file_name().to_string_lossy().to_string();
                    if name.starts_with("sub_tmp_")
                        || name.starts_with("sub_batch_")
                        || name.ends_with(".tmp")
                    {
                        let _ = fs::remove_file(f.path());
                    }
                }
            }
            let uploads = e.path().join("uploads");
            if let Ok(files) = fs::read_dir(&uploads) {
                for f in files.filter_map(Result::ok) {
                    let name = f.file_name().to_string_lossy().to_string();
                    if name.ends_with(".part") || name.ends_with(".tmp") {
                        let _ = fs::remove_file(f.path());
                    }
                }
            }
        }
    }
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
            let _ = tokio::task::spawn_blocking(sweep_stale_sessions).await;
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
}

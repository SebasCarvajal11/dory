mod core;
mod routes;
mod state;
mod studio;

use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderValue, Method};
use axum::middleware;
use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "dory_backend=info,tower_http=info".into()),
        )
        .init();

    // Ensure root sessions workspace exists & start TTL janitor
    let _ = core::session::sessions_root_dir();
    core::session::spawn_janitor();

    let static_dir = std::env::var("DORY_STATIC_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("../frontend/dist"));
    let index_file = static_dir.join("index.html");

    // Restrict CORS to explicitly configured origins (same-origin requests work automatically)
    let allowed_origins: Vec<HeaderValue> = std::env::var("DORY_ALLOWED_ORIGINS")
        .unwrap_or_else(|_| "http://localhost:5173,http://127.0.0.1:5173".to_string())
        .split(',')
        .filter_map(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() { None } else { HeaderValue::from_str(trimmed).ok() }
        })
        .collect();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed_origins))
        .allow_methods([Method::GET, Method::POST, Method::DELETE, Method::OPTIONS])
        .allow_headers([
            header::CONTENT_TYPE,
            header::RANGE,
            header::HeaderName::from_static("x-file-ext"),
            header::HeaderName::from_static("x-upload-id"),
            header::HeaderName::from_static("x-chunk-index"),
            header::HeaderName::from_static("x-chunk-total"),
        ])
        .allow_credentials(true);

    let max_upload = core::session::max_upload_bytes() as usize;
    let max_voice = core::session::max_voiceover_bytes() as usize;

    let api = Router::new()
        // Health, session, SSE events, cache, fonts, jobs
        .route("/health", get(routes::health::health_check))
        .route("/session", get(routes::health::session_info))
        .route("/events", get(routes::health::sse_events))
        .route("/fonts", get(routes::health::list_system_fonts))
        .route("/cache", get(routes::health::get_cache_stats))
        .route("/cache/clear", post(routes::health::clear_cache))
        .route("/job/cancel", post(routes::health::cancel_job))
        // Media storage & Range streaming (custom body limits per endpoint)
        .route(
            "/media/upload",
            post(routes::media::upload_media).layer(DefaultBodyLimit::max(max_upload + 4 * 1024 * 1024)),
        )
        .route(
            "/media/upload/chunk",
            post(routes::media::upload_media_chunk).layer(DefaultBodyLimit::max(24 * 1024 * 1024)),
        )
        .route(
            "/media/upload/chunk/{upload_id}",
            axum::routing::delete(routes::media::abort_media_chunk_upload),
        )
        .route("/media/upload/complete", post(routes::media::complete_media_chunk_upload))
        .route("/media/precheck", post(routes::media::precheck_media))
        .route(
            "/media/voiceover",
            post(routes::media::upload_voiceover).layer(DefaultBodyLimit::max(max_voice)),
        )
        .route("/media/list", get(routes::media::list_media))
        .route("/media/file", get(routes::media::serve_media_file))
        .route("/media/delete", post(routes::media::delete_media))
        .route("/media/exists", post(routes::media::check_files_exist))
        .route("/media/mtime", post(routes::media::get_file_mtime))
        .route("/media/probe", post(routes::media::probe_media))
        // Exports listing & deletion
        .route("/exports", get(routes::exports::list_exports))
        .route("/exports/delete", post(routes::exports::delete_export))
        // Studio engine
        .route("/studio/encoder-info", get(routes::studio::encoder_info))
        .route("/studio/proxy", post(routes::studio::generate_proxy))
        .route("/studio/proxies/lookup", post(routes::studio::lookup_proxies))
        .route("/studio/scene-cuts", post(routes::studio::detect_scene_cuts))
        .route("/studio/reverse-audio", post(routes::studio::extract_reversed_audio))
        .route("/studio/waveform", post(routes::studio::extract_waveform))
        .route("/studio/filmstrip", post(routes::studio::extract_filmstrip))
        .route("/studio/freeze-frame", post(routes::studio::extract_freeze_frame))
        .route("/studio/beats", post(routes::studio::detect_beats))
        .route("/studio/hook-window", post(routes::studio::detect_hook_window))
        .route("/studio/sfx", post(routes::studio::generate_sfx))
        .route("/studio/lut", post(routes::studio::load_lut))
        .route("/studio/silence-smart", post(routes::studio::detect_silence_smart))
        .route("/studio/srt/import", post(routes::studio::import_srt))
        .route("/studio/srt/export", post(routes::studio::export_srt))
        .route("/studio/export/video", post(routes::studio::export_video))
        .route("/studio/export/gif", post(routes::studio::export_gif))
        .route("/studio/export/audio", post(routes::studio::export_audio))
        .route("/studio/export/thumbnail", post(routes::studio::export_thumbnail))
        // Studio projects & autosave
        .route("/studio/projects/autosave", get(routes::studio::read_autosave).post(routes::studio::write_autosave).delete(routes::studio::clear_autosave))
        .route("/studio/projects/recents", get(routes::studio::list_recents).post(routes::studio::record_recent))
        .route("/studio/projects/save", post(routes::studio::save_project))
        .route("/studio/projects/open", post(routes::studio::open_project))
        .route("/studio/projects/rename", post(routes::studio::rename_project))
        .route("/studio/projects/duplicate", post(routes::studio::duplicate_project))
        .route("/studio/projects/delete", post(routes::studio::delete_project))
        // Studio AI engines (Whisper + MDX-Net Vocals, OpenCV Auto-Reframe, ONNX U2Net Bg Remove)
        .route("/studio/ai/status", get(routes::studio::ai_status))
        .route("/studio/subtitles/auto", post(routes::studio::auto_subtitles_batch))
        .route("/studio/reframe/faces", post(routes::studio::reframe_faces))
        .route("/studio/bg/remove", post(routes::studio::bg_remove))
        .route("/studio/bg/cleanup", post(routes::studio::bg_cleanup))
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(middleware::from_fn(core::session::session_middleware));

    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&static_dir).not_found_service(ServeFile::new(index_file)))
        .layer(middleware::from_fn(core::session::security_headers_middleware))
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let port: u16 = std::env::var("DORY_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8088);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(
        "DORY backend listening on http://{addr} (data={}, static={})",
        core::exec::data_dir().display(),
        static_dir.display()
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("No se pudo abrir el puerto de DORY");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .expect("Error en el servidor DORY");
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).expect("No se pudo registrar SIGTERM");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
    tracing::info!("Apagando servidor DORY limpiamente...");
    let _ = core::job_control::cancel_active_job();
}

mod core;
mod routes;
mod state;
mod studio;

use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};
use axum::Router;
use tower_http::cors::{Any, CorsLayer};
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

    // Ensure workspace directories exist on startup
    let _ = core::exec::uploads_dir();
    let _ = core::exec::exports_dir();
    let _ = core::exec::cache_dir();
    let _ = core::exec::projects_dir();

    let static_dir = std::env::var("DORY_STATIC_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("../frontend/dist"));
    let index_file = static_dir.join("index.html");

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let api = Router::new()
        // Health, SSE events, cache, fonts, jobs
        .route("/health", get(routes::health::health_check))
        .route("/events", get(routes::health::sse_events))
        .route("/fonts", get(routes::health::list_system_fonts))
        .route("/cache", get(routes::health::get_cache_stats))
        .route("/cache/clear", post(routes::health::clear_cache))
        .route("/job/cancel", post(routes::health::cancel_job))
        // Media storage & Range streaming
        .route("/media/upload", post(routes::media::upload_media))
        .route("/media/list", get(routes::media::list_media))
        .route("/media/file", get(routes::media::serve_media_file))
        .route("/media/delete", post(routes::media::delete_media))
        .route("/media/exists", post(routes::media::check_files_exist))
        .route("/media/mtime", post(routes::media::get_file_mtime))
        .route("/media/probe", post(routes::media::probe_media))
        .route("/media/voiceover", post(routes::media::upload_voiceover))
        // Exports listing
        .route("/exports", get(routes::exports::list_exports))
        // Studio engine
        .route("/studio/encoder-info", get(routes::studio::encoder_info))
        .route("/studio/proxy", post(routes::studio::generate_proxy))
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
        // Studio AI engines (Whisper, OpenCV Auto-Reframe, ONNX U2Net Bg Remove)
        .route("/studio/ai/status", get(routes::studio::ai_status))
        .route("/studio/subtitles/auto", post(routes::studio::auto_subtitles_batch))
        .route("/studio/reframe/faces", post(routes::studio::reframe_faces))
        .route("/studio/bg/remove", post(routes::studio::bg_remove))
        .layer(DefaultBodyLimit::max(512 * 1024 * 1024)); // 512 MB upload limit

    let app = Router::new()
        .nest("/api", api)
        .fallback_service(ServeDir::new(&static_dir).not_found_service(ServeFile::new(index_file)))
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
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Error en el servidor DORY");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("Apagando servidor DORY limpiamente...");
    let _ = core::job_control::cancel_active_job();
}

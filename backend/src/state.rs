use std::sync::OnceLock;
use serde::Serialize;
use tokio::sync::broadcast;

#[derive(Clone, Debug, Serialize)]
pub struct SseEvent {
    pub event: String,
    pub payload: serde_json::Value,
    #[serde(skip)]
    pub sid: Option<String>,
}

static EVENT_BUS: OnceLock<broadcast::Sender<SseEvent>> = OnceLock::new();

pub fn event_tx() -> &'static broadcast::Sender<SseEvent> {
    EVENT_BUS.get_or_init(|| {
        let (tx, _) = broadcast::channel(1024);
        tx
    })
}

pub fn emit_event<T: Serialize>(event: &str, payload: T) {
    if let Ok(value) = serde_json::to_value(payload) {
        let _ = event_tx().send(SseEvent {
            event: event.to_string(),
            payload: value,
            sid: crate::core::session::current_sid(),
        });
    }
}

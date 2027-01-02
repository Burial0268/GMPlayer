use std::collections::VecDeque;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Listener, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

const DEEP_LINK_EVENT: &str = "deep-link://new-url";
pub const PENDING_ORPHEUS_EVENT: &str = "orpheus://pending";

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingOrpheusUrl {
    id: u64,
    url: String,
}

#[derive(Default)]
pub struct PendingOrpheusUrls {
    state: Mutex<QueueState>,
}

#[derive(Default)]
struct QueueState {
    startup_initialized: bool,
    next_id: u64,
    pending: VecDeque<PendingOrpheusUrl>,
}

impl PendingOrpheusUrls {
    fn enqueue(&self, url: String) -> PendingOrpheusUrl {
        let mut state = self.state.lock().unwrap();
        let entry = PendingOrpheusUrl {
            id: state.next_id,
            url,
        };
        state.next_id += 1;
        state.pending.push_back(entry.clone());
        entry
    }

    fn pending_with_startup_urls(
        &self,
        read_current: impl FnOnce() -> Option<Vec<String>>,
    ) -> Vec<PendingOrpheusUrl> {
        let startup_urls = if self.state.lock().unwrap().startup_initialized {
            None
        } else {
            read_current()
        };

        let mut state = self.state.lock().unwrap();
        if !state.startup_initialized {
            if let Some(urls) = startup_urls {
                state.startup_initialized = true;
                for url in urls {
                    // The plugin can report its launch URL both through its event and
                    // its current-URL API. Keep the event's queue entry in that case.
                    if state.pending.iter().any(|entry| entry.url == url) {
                        continue;
                    }

                    let entry = PendingOrpheusUrl {
                        id: state.next_id,
                        url,
                    };
                    state.next_id += 1;
                    state.pending.push_back(entry);
                }
            }
        }
        state.pending.iter().cloned().collect()
    }

    fn acknowledge(&self, id: u64) -> bool {
        let mut state = self.state.lock().unwrap();
        let Some(index) = state.pending.iter().position(|entry| entry.id == id) else {
            return false;
        };
        state.pending.remove(index);
        true
    }
}

/// Capture plugin events in the app process and forward queue entries only to
/// the main WebView. Queue state remains available if that WebView is absent.
pub fn install(app: &AppHandle) {
    let app_handle = app.clone();
    #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        if let Err(error) = app.deep_link().register_all() {
            log::warn!("Failed to register deep-link schemes: {error}");
        }
    }

    app.listen(DEEP_LINK_EVENT, move |event| {
        let urls = match serde_json::from_str::<Vec<String>>(event.payload()) {
            Ok(urls) => urls,
            Err(error) => {
                log::warn!("Failed to decode deep-link event: {error}");
                return;
            }
        };

        for url in urls {
            let entry = app_handle.state::<PendingOrpheusUrls>().enqueue(url);
            let _ = app_handle.emit_to("main", PENDING_ORPHEUS_EVENT, entry);
        }
    });
}

#[tauri::command]
pub fn orpheus_pending_urls(
    app: AppHandle,
    state: tauri::State<'_, PendingOrpheusUrls>,
) -> Vec<PendingOrpheusUrl> {
    state.pending_with_startup_urls(|| match app.deep_link().get_current() {
        Ok(Some(urls)) => Some(urls.into_iter().map(|url| url.to_string()).collect()),
        Ok(None) => Some(Vec::new()),
        Err(error) => {
            log::warn!("Failed to read startup deep-link URLs: {error}");
            None
        }
    })
}

#[tauri::command]
pub fn orpheus_ack_url(id: u64, state: tauri::State<'_, PendingOrpheusUrls>) -> bool {
    state.acknowledge(id)
}

#[cfg(test)]
mod tests {
    use super::PendingOrpheusUrls;

    #[test]
    fn startup_urls_are_seeded_once_and_retained_until_acknowledged() {
        let urls = PendingOrpheusUrls::default();
        let mut reads = 0;
        let startup_urls = || {
            reads += 1;
            Some(vec!["orpheus://first".into(), "orpheus://second".into()])
        };

        let first = urls.pending_with_startup_urls(startup_urls);
        assert_eq!(
            first
                .iter()
                .map(|entry| entry.url.as_str())
                .collect::<Vec<_>>(),
            vec!["orpheus://first", "orpheus://second"]
        );
        assert_eq!(urls.pending_with_startup_urls(|| Some(Vec::new())), first);
        assert_eq!(reads, 1);
        assert!(urls.acknowledge(first[0].id));
        assert_eq!(
            urls.pending_with_startup_urls(|| Some(Vec::new())),
            vec![first[1].clone()]
        );
        assert!(!urls.acknowledge(first[0].id));
    }

    #[test]
    fn a_plugin_event_and_startup_snapshot_do_not_duplicate_the_same_url() {
        let urls = PendingOrpheusUrls::default();
        let event = urls.enqueue("orpheus://same".into());

        let pending = urls.pending_with_startup_urls(|| Some(vec!["orpheus://same".into()]));

        assert_eq!(pending, vec![event]);
    }

    #[test]
    fn an_event_arriving_during_startup_read_is_not_duplicated() {
        let urls = PendingOrpheusUrls::default();

        let pending = urls.pending_with_startup_urls(|| {
            let event = urls.enqueue("orpheus://same".into());
            Some(vec![event.url])
        });

        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].url, "orpheus://same");
    }

    #[test]
    fn repeated_protocol_events_keep_distinct_queue_ids_and_order() {
        let urls = PendingOrpheusUrls::default();
        let first = urls.enqueue("orpheus://same".into());
        let second = urls.enqueue("orpheus://same".into());

        let pending = urls.pending_with_startup_urls(|| Some(Vec::new()));

        assert_eq!(pending, vec![first, second]);
        assert_ne!(pending[0].id, pending[1].id);
    }

    #[test]
    fn startup_url_read_can_retry_after_a_plugin_error() {
        let urls = PendingOrpheusUrls::default();

        assert!(urls.pending_with_startup_urls(|| None).is_empty());
        let pending = urls.pending_with_startup_urls(|| Some(vec!["orpheus://retry".into()]));

        assert_eq!(pending[0].url, "orpheus://retry");
    }
}

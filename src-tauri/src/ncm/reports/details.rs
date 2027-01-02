//! Room metadata follows the server order. A late or unavailable future row
//! must not hold the active decoder's row back from a new WebView.
use super::*;
use std::collections::HashSet;

impl Reports {
    pub(super) fn start_hydration(
        self: &Arc<Self>,
        room_id: &str,
        generation: u64,
        hydrate: Option<(u64, Vec<String>)>,
        config: NativeResolverConfig,
    ) {
        if let Some((revision, ids)) = hydrate {
            let reports = Arc::clone(self);
            let room_id = room_id.to_owned();
            tauri::async_runtime::spawn(async move {
                reports
                    .hydrate_room_playlist(&room_id, generation, revision, ids, config)
                    .await;
            });
        }
    }

    async fn hydrate_room_playlist(
        &self,
        room_id: &str,
        generation: u64,
        revision: u64,
        ids: Vec<String>,
        config: NativeResolverConfig,
    ) {
        let mut next = Some((revision, ids));
        while let Some((revision, ids)) = next.take() {
            let missing = {
                let mut room = self.room.lock();
                if !room.is_current(room_id, generation) {
                    return;
                }
                if room.playlist_revision != revision {
                    room.hydrating = false;
                    next = room.begin_hydration(Instant::now());
                    continue;
                }
                room.missing_details(&ids)
            };
            for batch in missing.chunks(ROOM_PLAYLIST_DETAIL_BATCH) {
                let Ok(mut body) =
                    call(&config, "song_detail", json!({ "ids": batch.join(",") })).await
                else {
                    break;
                };
                if code(&body) != Some(200) {
                    break;
                }
                let Some(songs) = body["songs"].as_array_mut() else {
                    break;
                };
                let details = project_details(batch, std::mem::take(songs));
                let mut room = self.room.lock();
                if !room.is_current(room_id, generation) {
                    return;
                }
                if room.playlist_revision != revision {
                    break;
                }
                room.details.extend(details);
                if missing.len() > ROOM_PLAYLIST_DETAIL_BATCH && batch.first() == missing.first() {
                    room.publish_details(&self.app.state::<PlayerState>(), room_id, &ids);
                }
            }
            let mut room = self.room.lock();
            if !room.is_current(room_id, generation) {
                return;
            }
            room.hydrating = false;
            if room.playlist_revision != revision {
                // A new pick or a completed page overtook the old request.
                next = room.begin_hydration(Instant::now());
                continue;
            }
            room.publish_details(&self.app.state::<PlayerState>(), room_id, &ids);
            if room.hydrated_revision != Some(revision) {
                drop(room);
                self.log_room_error(generation, true, "incomplete room song details");
            }
        }
    }
}

fn project_details(requested: &[String], songs: Vec<Value>) -> HashMap<String, Value> {
    let wanted: HashSet<_> = requested.iter().collect();
    songs
        .into_iter()
        .filter_map(|mut song| {
            let id = parse_room_song_id(song.get("id")?)?;
            if !wanted.contains(&id) {
                return None;
            }
            song.as_object_mut()?.retain(|key, _| {
                key == "sourceId" || super::super::projection::TRACK_FIELDS.contains(&key.as_str())
            });
            song["id"] = Value::from(id.parse::<u64>().ok()?);
            Some((id, song))
        })
        .collect()
}

impl RoomState {
    fn missing_details(&mut self, ids: &[String]) -> Vec<String> {
        // Only the new queue and the last usable rows can survive this refresh.
        let keep: HashSet<_> = ids
            .iter()
            .map(String::as_str)
            .chain(
                self.playlist_entries
                    .iter()
                    .filter_map(|row| row.identity.netease_id()),
            )
            .collect();
        self.details.retain(|id, _| keep.contains(id.as_str()));
        let mut seen = HashSet::new();
        self.current_song_id
            .iter()
            .chain(ids)
            .filter(|id| !self.details.contains_key(*id) && seen.insert(*id))
            .cloned()
            .collect()
    }

    fn ready_tracks(&mut self, ids: &[String]) -> Option<Vec<Value>> {
        let rows = if ids.iter().all(|id| self.details.contains_key(id)) {
            self.hydrated_revision = Some(self.playlist_revision);
            let keep: HashSet<_> = ids.iter().collect();
            self.details.retain(|id, _| keep.contains(id));
            ids.iter().map(|id| self.details[id].clone()).collect()
        } else {
            // A single new playing row is useful. An arbitrary partial queue is not.
            let target = self.current_song_id.as_ref()?;
            let row = self.details.get(target)?;
            let previous = self
                .playlist_entries
                .iter()
                .filter_map(|entry| entry.identity.netease_id());
            if previous.clone().any(|id| id == target) {
                return None;
            }
            let mut rows: Vec<Value> = previous
                .map(|id| self.details.get(id).cloned())
                .collect::<Option<_>>()?;
            if self.multi.is_some() {
                rows.insert(0, row.clone());
            } else {
                rows.push(row.clone());
            }
            rows
        };
        Some(rows)
    }

    fn publish_details(&mut self, state: &PlayerState, room_id: &str, ids: &[String]) {
        let Some(tracks) = self.ready_tracks(ids) else {
            return;
        };
        let published: Vec<String> = tracks
            .iter()
            .filter_map(|song| parse_room_song_id(&song["id"]))
            .collect();
        self.playlist_entries = room_manifest_entries(&published, &tracks);
        let _ = state.try_send_msg(AudioThreadMessage::ListenTogetherSetPlaylist {
            room_playlist: self.playlist_entries.clone(),
        });
        state.publish_room_playlist(Some(NativeRoomPlaylist {
            room_id: room_id.into(),
            tracks: Some(tracks),
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_future_details_keep_the_last_good_queue_and_deliver_the_target_first() {
        let mut room = RoomState::default();
        let old = vec!["42".to_owned(), "43".to_owned()];
        room.observe(Some(old.clone()), None, None);
        room.details = project_details(
            &old,
            vec![json!({"id":43}), json!({"id":"42","unknown":true})],
        );
        let rows = room.ready_tracks(&old).unwrap();
        assert_eq!(rows, vec![json!({"id":42}), json!({"id":43})]);
        room.playlist_entries = room_manifest_entries(&old, &rows);
        room.current_song_id = Some("45".into());
        let next = vec!["44".to_owned(), "45".to_owned(), "44".to_owned()];
        room.observe(Some(next.clone()), None, None);
        assert_eq!(room.missing_details(&next), ["45", "44"]);
        room.details.extend(project_details(
            &next,
            vec![json!({"id":45}), json!({"id":123})],
        ));
        assert!(!room.details.contains_key("123"));
        let partial = room.ready_tracks(&next).unwrap();
        assert_eq!(
            partial,
            vec![json!({"id":42}), json!({"id":43}), json!({"id":45})]
        );
        assert_ne!(room.hydrated_revision, Some(room.playlist_revision));
        room.playlist_entries =
            room_manifest_entries(&["42".into(), "43".into(), "45".into()], &partial);
        assert!(room.ready_tracks(&next).is_none());
        assert_eq!(room.missing_details(&next), ["44"]);
        room.details
            .extend(project_details(&next, vec![json!({"id":44})]));
        assert_eq!(
            room.ready_tracks(&next).unwrap(),
            vec![json!({"id":44}), json!({"id":45}), json!({"id":44})]
        );
        assert_eq!(room.details.len(), 2);
        assert_eq!(room.hydrated_revision, Some(room.playlist_revision));
        room.observe(Some(vec![]), None, None);
        assert!(room.details.is_empty());
    }

    #[test]
    fn no_arbitrary_partial_replacement_or_restart_before_a_local_write_is_read_back() {
        let mut room = RoomState::default();
        let ids = vec!["42".into(), "43".into()];
        room.observe(Some(ids.clone()), None, None);
        room.details = project_details(&ids, vec![json!({"id":42})]);
        assert!(room.ready_tracks(&ids).is_none());
        let receipt = room.remember_local_change(None, false);
        room.finish_local_change(receipt);
        assert!(room.begin_hydration(Instant::now()).is_none());
        room.observe(Some(vec!["43".into()]), None, None);
        assert_eq!(room.begin_hydration(Instant::now()).unwrap().1, ["43"]);
    }
}

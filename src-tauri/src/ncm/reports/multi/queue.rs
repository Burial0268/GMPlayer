use super::*;
use std::collections::HashSet;

#[derive(Default)]
pub(super) struct QueueState {
    revision: u64,
    loading: bool,
    loaded: Option<Instant>,
    pub(super) error: bool,
}

impl QueueState {
    pub(super) fn invalidate(&mut self) {
        self.revision += 1;
        self.loaded = None;
        self.loading = false;
    }

    pub(super) fn begin(
        &mut self,
        timeline: Option<&Timeline>,
        now: Instant,
    ) -> Option<(u64, Timeline)> {
        let timeline = timeline?;
        if self.loading
            || self
                .loaded
                .is_some_and(|last| now.saturating_duration_since(last) < HEARTBEAT_PERIOD)
        {
            return None;
        }
        self.loading = true;
        Some((self.revision, timeline.clone()))
    }
}

#[derive(Default)]
struct Pages {
    cursors: HashSet<String>,
    seen: HashMap<String, String>,
    ids: Vec<String>,
    current: Option<usize>,
}

impl Pages {
    fn append(&mut self, body: &Value, timeline: &Timeline) -> Result<Option<String>, ()> {
        if code(body) != Some(200) {
            return Err(());
        }
        let data = &body["data"];
        let rows = data["songLists"].as_array().ok_or(())?;
        for row in rows {
            let song = parse_room_song_id(&row["songInfo"]["resourceId"]).ok_or(())?;
            let biz = parse_room_song_id(&row["songInfo"]["bizId"]).ok_or(())?;
            if let Some(existing) = self.seen.get(&biz) {
                if *existing != song {
                    return Err(());
                }
                continue;
            }
            if biz == timeline.biz {
                if song != timeline.clock.song_id {
                    return Err(());
                }
                self.current = Some(self.ids.len());
            }
            self.seen.insert(biz, song.clone());
            self.ids.push(song);
        }
        if data["page"]["more"].as_bool().ok_or(())? {
            let cursor = data["page"]["cursor"].as_str().ok_or(())?;
            if rows.is_empty() || cursor.is_empty() || !self.cursors.insert(cursor.into()) {
                return Err(());
            }
            return Ok(Some(cursor.into()));
        }
        if let Some(current) = self.current {
            self.ids.rotate_left(current);
        } else {
            self.ids.insert(0, timeline.clock.song_id.clone());
        }
        Ok(None)
    }
}

impl Reports {
    pub(super) async fn fetch_multi_queue(
        self: &Arc<Self>,
        id: String,
        generation: u64,
        token: u64,
        timeline: Timeline,
        config: NativeResolverConfig,
    ) {
        let mut pages = Pages::default();
        let mut cursor = String::new();
        let valid = |room: &RoomState| {
            room.is_current(&id, generation)
                && room
                    .multi
                    .as_ref()
                    .is_some_and(|m| m.queue.revision == token)
        };
        let complete = loop {
            if !valid(&self.room.lock()) {
                return;
            }
            let request = query(
                "wait/song/list",
                json!({
                    "roomId": id,
                    "page": json!({ "size": 20, "cursor": cursor }).to_string(),
                }),
            );
            let Ok(body) = call(&config, "api", request).await else {
                break false;
            };
            match pages.append(&body, &timeline) {
                Ok(Some(next)) => cursor = next,
                Ok(None) => break true,
                Err(()) => break false,
            }
        };
        let mut room = self.room.lock();
        if !valid(&room) {
            return;
        }
        let state = self.app.state::<PlayerState>();
        let multi = room.multi.as_mut().unwrap();
        multi.queue.loading = false;
        multi.queue.error = !complete;
        multi.publish(&state);
        if !complete {
            drop(room);
            self.log_room_error(generation, true, "incomplete group queue");
            return;
        }
        multi.queue.loaded = Some(Instant::now());
        room.observe(Some(pages.ids), None, None);
        let hydrate = room.begin_hydration(Instant::now());
        drop(room);
        self.start_hydration(&id, generation, hydrate, config);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(rows: &[(u64, u64)], cursor: &str) -> Value {
        let rows: Vec<_> = rows
            .iter()
            .map(|(song, biz)| {
                json!({
                    "songInfo":{"resourceId":song.to_string(),"bizId":biz}
                })
            })
            .collect();
        json!({"code":200, "data":{"songLists": rows, "page":{"more":!cursor.is_empty(),"cursor":cursor}}})
    }

    #[test]
    fn pages_are_ordered_around_the_current_pick_not_the_first_matching_song() {
        let clock = super::super::tests::clock();
        let mut pages = Pages::default();
        assert_eq!(
            pages.append(&page(&[(99, 503), (42, 501)], "20"), &clock),
            Ok(Some("20".into()))
        );
        assert_eq!(
            pages.append(&page(&[(42, 501), (42, 502)], ""), &clock),
            Ok(None)
        );
        assert_eq!(pages.ids, ["42", "42", "99"]);
        let mut waiting = Pages::default();
        waiting.append(&page(&[], ""), &clock).unwrap();
        assert_eq!(waiting.ids, ["42"]);
    }

    #[test]
    fn stale_pages_and_cycles_cannot_replace_a_newer_complete_queue() {
        let clock = super::super::tests::clock();
        let mut pages = Pages::default();
        let part = page(&[(99, 503)], "20");
        pages.append(&part, &clock).unwrap();
        assert!(pages.append(&part, &clock).is_err());
        assert!(
            Pages::default()
                .append(&page(&[(9, 501)], ""), &clock)
                .is_err()
        );
        assert!(
            Pages::default()
                .append(&json!({"code":200}), &clock)
                .is_err()
        );
        let mut queue = QueueState::default();
        let (first, _) = queue.begin(Some(&clock), Instant::now()).unwrap();
        assert!(queue.begin(Some(&clock), Instant::now()).is_none());
        queue.invalidate();
        assert_ne!(queue.begin(Some(&clock), Instant::now()).unwrap().0, first);
    }
}

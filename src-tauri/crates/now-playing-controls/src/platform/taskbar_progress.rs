//! 任务栏按钮上的进度条显示什么：有后台任务（下载）时是任务的进度，否则是播放进度（可关闭）

use std::time::{Duration, Instant};

use crate::model::{PlaybackStatus, TaskbarProgress};

/// `position` 在 `at` 这一刻成立，之后的位置由此推算：稳定播放时没有新的位置送来
#[derive(Clone, Copy)]
pub struct Timeline {
    pub position: Duration,
    /// 零表示未知
    pub total: Duration,
    pub at: Instant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressState {
    Running,
    Paused,
    Failed,
}

/// 返回进度条的状态与 0.0 ~ 1.0 的进度，`None` 表示不显示
pub fn shown(
    progress: TaskbarProgress,
    status: Option<PlaybackStatus>,
    timeline: Option<Timeline>,
    now: Instant,
) -> Option<(ProgressState, f64)> {
    if let Some(task) = progress.task {
        let state = if task.failed {
            ProgressState::Failed
        } else {
            ProgressState::Running
        };
        return Some((state, task.fraction));
    }

    let timeline = timeline.filter(|timeline| progress.playback && !timeline.total.is_zero())?;
    let (state, position) = match status? {
        PlaybackStatus::Playing => (
            ProgressState::Running,
            timeline.position + now.duration_since(timeline.at),
        ),
        PlaybackStatus::Paused => (ProgressState::Paused, timeline.position),
    };
    Some((state, position.div_duration_f64(timeline.total).min(1.0)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::TaskProgress;

    #[test]
    fn a_task_comes_before_playback_and_playback_runs_on_by_itself() {
        let at = Instant::now();
        let now = at + Duration::from_secs(30);
        let playing = Some(PlaybackStatus::Playing);
        let paused = Some(PlaybackStatus::Paused);
        let on = TaskbarProgress {
            playback: true,
            task: None,
        };
        let song = |total| {
            Some(Timeline {
                position: Duration::from_secs(20),
                total: Duration::from_secs(total),
                at,
            })
        };

        assert_eq!(
            shown(on, playing, song(200), now),
            Some((ProgressState::Running, 0.25))
        );
        assert_eq!(
            shown(on, paused, song(200), now),
            Some((ProgressState::Paused, 0.1))
        );
        // 超过结尾时停在结尾；时长未知或没有会话时不显示
        assert_eq!(
            shown(on, playing, song(40), now),
            Some((ProgressState::Running, 1.0))
        );
        assert_eq!(shown(on, playing, song(0), now), None);
        assert_eq!(shown(on, None, song(200), now), None);

        // 关掉播放进度后，任务的进度照常显示
        let off = TaskbarProgress::default();
        assert_eq!(shown(off, playing, song(200), now), None);
        assert_eq!(shown(off, paused, song(200), now), None);
        let task = |failed| TaskbarProgress {
            playback: false,
            task: Some(TaskProgress {
                fraction: 0.5,
                failed,
            }),
        };
        assert_eq!(
            shown(task(false), paused, song(200), now),
            Some((ProgressState::Running, 0.5))
        );
        assert_eq!(
            shown(task(true), None, None, now),
            Some((ProgressState::Failed, 0.5))
        );
    }
}

//! 任务栏按钮上的进度条显示什么：有后台任务（下载）时是任务的进度，否则是播放进度

use std::time::{Duration, Instant};

use crate::model::{PlaybackStatus, TaskProgress};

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
    task: Option<TaskProgress>,
    status: Option<PlaybackStatus>,
    timeline: Option<Timeline>,
    now: Instant,
) -> Option<(ProgressState, f64)> {
    if let Some(task) = task {
        let state = if task.failed {
            ProgressState::Failed
        } else {
            ProgressState::Running
        };
        return Some((state, task.fraction));
    }

    let timeline = timeline.filter(|timeline| !timeline.total.is_zero())?;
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

    #[test]
    fn a_task_comes_before_playback_and_playback_runs_on_by_itself() {
        let at = Instant::now();
        let now = at + Duration::from_secs(30);
        let playing = Some(PlaybackStatus::Playing);
        let paused = Some(PlaybackStatus::Paused);
        let song = |total| {
            Some(Timeline {
                position: Duration::from_secs(20),
                total: Duration::from_secs(total),
                at,
            })
        };

        assert_eq!(
            shown(None, playing, song(200), now),
            Some((ProgressState::Running, 0.25))
        );
        assert_eq!(
            shown(None, paused, song(200), now),
            Some((ProgressState::Paused, 0.1))
        );
        // 超过结尾时停在结尾；时长未知或没有会话时不显示
        assert_eq!(
            shown(None, playing, song(40), now),
            Some((ProgressState::Running, 1.0))
        );
        assert_eq!(shown(None, playing, song(0), now), None);
        assert_eq!(shown(None, None, song(200), now), None);

        let task = |failed| {
            Some(TaskProgress {
                fraction: 0.5,
                failed,
            })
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

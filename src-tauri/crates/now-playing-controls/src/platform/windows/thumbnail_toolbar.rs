//! 任务栏缩略图工具栏（Thumbnail Toolbar）：上一首、播放/暂停、下一首
//!
//! 窗口子类化和 `ITaskbarList3` 都属于窗口所在的线程，本模块的函数只能在该线程上调用

use std::cell::Cell;

use anyhow::{Result, ensure};
use tracing::{debug, info, warn};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        Globalization::GetUserDefaultUILanguage,
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
            Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW},
        },
        UI::{
            Shell::{
                DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetWindowSubclass, THB_FLAGS,
                THB_ICON, THB_TOOLTIP, THBF_ENABLED, THBF_HIDDEN, THBN_CLICKED, THUMBBUTTON,
                TaskbarList,
            },
            WindowsAndMessaging::{
                ChangeWindowMessageFilterEx, CreateIcon, GetSystemMetrics, HICON, MSGFLT_ALLOW,
                RegisterWindowMessageW, SM_CXICON, WM_COMMAND, WM_NCDESTROY, WM_SETTINGCHANGE,
            },
        },
    },
    core::{Owned, w},
};

use crate::{
    EventCallback,
    model::{PlaybackStatus, SystemMediaEvent, SystemMediaEventType},
    platform::transport_glyphs::{self as glyphs, Glyph},
};

const SUBCLASS_ID: usize = 0x5448_4d42;

const PREVIOUS_ID: u32 = 1;
const PLAY_PAUSE_ID: u32 = 2;
const NEXT_ID: u32 = 3;

thread_local! {
    /// 与会话一样伴随整个进程，因此直接泄漏：否则进程退出时才析构，那时已不能再调用 COM
    static TOOLBAR: Cell<Option<&'static Toolbar>> = const { Cell::new(None) };
}

struct Toolbar {
    hwnd: HWND,
    taskbar: ITaskbarList3,
    callback: EventCallback,
    /// 任务栏按钮（重新）创建后收到的消息：窗口从托盘恢复或资源管理器重启后，工具栏需要重新添加
    button_created: u32,
    /// `None` 表示没有可控制的会话。按钮一经添加就无法移除，只能隐藏
    status: Cell<Option<PlaybackStatus>>,
    light: Cell<bool>,
}

pub fn install(hwnd: isize, callback: EventCallback) -> Result<()> {
    let hwnd = HWND(hwnd as _);
    let taskbar: ITaskbarList3 =
        unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER) }?;
    unsafe { taskbar.HrInit() }?;

    let button_created = unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) };
    // 以管理员身份运行时，默认会拦下资源管理器发来的消息
    for message in [button_created, WM_COMMAND] {
        let _ = unsafe { ChangeWindowMessageFilterEx(hwnd, message, MSGFLT_ALLOW, None) };
    }

    let toolbar: &'static Toolbar = Box::leak(Box::new(Toolbar {
        hwnd,
        taskbar,
        callback,
        button_created,
        status: Cell::new(None),
        light: Cell::new(false),
    }));
    ensure!(
        unsafe { SetWindowSubclass(hwnd, Some(toolbar_proc), SUBCLASS_ID, 0) }.as_bool(),
        "无法子类化窗口"
    );
    TOOLBAR.set(Some(toolbar));

    // 窗口此时可能还没有任务栏按钮，那样会在 `button_created` 时再添加
    if let Err(e) = toolbar.push(ITaskbarList3::ThumbBarAddButtons) {
        debug!("暂时无法添加缩略图工具栏: {e}");
    }
    Ok(())
}

pub fn uninstall() {
    set_status(None);
    if let Some(toolbar) = TOOLBAR.take() {
        let _ = unsafe { RemoveWindowSubclass(toolbar.hwnd, Some(toolbar_proc), SUBCLASS_ID) };
    }
}

pub fn set_status(status: Option<PlaybackStatus>) {
    if let Some(toolbar) = TOOLBAR.get() {
        if toolbar.status.replace(status) != status {
            toolbar.update();
        }
    }
}

impl Toolbar {
    fn update(&self) {
        // 窗口隐藏时没有任务栏按钮，失败是正常的：重新显示时会按最新状态添加
        if let Err(e) = self.push(ITaskbarList3::ThumbBarUpdateButtons) {
            debug!("更新缩略图工具栏失败: {e}");
        }
    }

    /// 按当前状态生成全部按钮，并交给 `send`（添加或更新）
    fn push(
        &self,
        send: unsafe fn(&ITaskbarList3, HWND, &[THUMBBUTTON]) -> windows::core::Result<()>,
    ) -> Result<()> {
        let light = taskbar_is_light();
        self.light.set(light);
        let shade = if light { 0 } else { u8::MAX };

        let status = self.status.get();
        let flags = if status.is_some() {
            THBF_ENABLED
        } else {
            THBF_HIDDEN
        };

        // 与托盘弹窗相同，跟随系统语言
        let chinese = unsafe { GetUserDefaultUILanguage() } & 0x3ff == 0x04;
        let t = |zh: &'static str, en: &'static str| if chinese { zh } else { en };
        let play_pause = if status == Some(PlaybackStatus::Playing) {
            (PLAY_PAUSE_ID, glyphs::PAUSE, t("暂停", "Pause"))
        } else {
            (PLAY_PAUSE_ID, glyphs::PLAY, t("播放", "Play"))
        };
        let faces = [
            (PREVIOUS_ID, glyphs::PREVIOUS, t("上一首", "Previous")),
            play_pause,
            (NEXT_ID, glyphs::NEXT, t("下一首", "Next")),
        ];

        // 任务栏会复制图标，这里的只需存活到调用结束
        let mut icons = Vec::with_capacity(faces.len());
        let mut buttons = [THUMBBUTTON::default(); 3];
        for (button, (id, glyph, tip)) in buttons.iter_mut().zip(faces) {
            let icon = create_icon(glyph, shade)?;
            button.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
            button.iId = id;
            button.hIcon = *icon;
            button.dwFlags = flags;
            for (slot, unit) in button.szTip.iter_mut().zip(tip.encode_utf16()) {
                *slot = unit;
            }
            icons.push(icon);
        }

        unsafe { send(&self.taskbar, self.hwnd, &buttons) }?;
        Ok(())
    }

    fn click(&self, id: u32) {
        let event = match id {
            PREVIOUS_ID => SystemMediaEventType::PreviousSong,
            PLAY_PAUSE_ID if self.status.get() == Some(PlaybackStatus::Playing) => {
                SystemMediaEventType::Pause
            }
            PLAY_PAUSE_ID => SystemMediaEventType::Play,
            NEXT_ID => SystemMediaEventType::NextSong,
            _ => return,
        };
        info!(?event, "缩略图工具栏按钮被按下");
        (self.callback)(SystemMediaEvent::new(event));
    }
}

unsafe extern "system" fn toolbar_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    _ref_data: usize,
) -> LRESULT {
    if let Some(toolbar) = TOOLBAR.get() {
        match message {
            WM_COMMAND if (wparam.0 >> 16) as u32 & 0xffff == THBN_CLICKED => {
                toolbar.click(wparam.0 as u32 & 0xffff);
                return LRESULT(0);
            }
            WM_SETTINGCHANGE if taskbar_is_light() != toolbar.light.get() => toolbar.update(),
            WM_NCDESTROY => {
                TOOLBAR.set(None);
                let _ = unsafe { RemoveWindowSubclass(hwnd, Some(toolbar_proc), SUBCLASS_ID) };
            }
            _ if message == toolbar.button_created => {
                if let Err(e) = toolbar.push(ITaskbarList3::ThumbBarAddButtons) {
                    warn!("添加缩略图工具栏失败: {e}");
                }
            }
            _ => {}
        }
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

fn create_icon(glyph: Glyph, shade: u8) -> Result<Owned<HICON>> {
    let size = unsafe { GetSystemMetrics(SM_CXICON) };
    let pixels = glyphs::render(glyph, size as usize, shade);
    // 32 位图标使用 alpha 通道，AND 掩码留空即可
    let mask = vec![0u8; pixels.len() / 4];
    let icon = unsafe { CreateIcon(None, size, size, 1, 32, mask.as_ptr(), pixels.as_ptr()) }?;
    Ok(unsafe { Owned::new(icon) })
}

/// 缩略图浮窗与任务栏同色。旧版 Windows 10 没有这个值，任务栏总是深色
fn taskbar_is_light() -> bool {
    let mut light = 0u32;
    let mut size = size_of::<u32>() as u32;
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("SystemUsesLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut light).cast()),
            Some(&raw mut size),
        )
    };
    read.is_ok() && light != 0
}

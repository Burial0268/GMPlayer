//! The menu bar. Tauri's default menu is in English only, has nothing of ours in it, and its Quit
//! ends the process without `exit_after_flush`.

use objc2_foundation::NSLocale;
use tauri::menu::{
    Menu, MenuBuilder, MenuEvent, MenuItemBuilder, SubmenuBuilder, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Wry};

use crate::desktop::window::{commands::exit_after_flush, config::WindowConfig, manager as wm};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    // The system's language, as in the tray popup (`TrayPopup/texts.ts`).
    let chinese = NSLocale::preferredLanguages()
        .firstObject()
        .is_some_and(|language| language.to_string().starts_with("zh"));
    let t = |zh: &'static str, en: &'static str| if chinese { zh } else { en };

    let settings = MenuItemBuilder::with_id("settings", t("设置…", "Settings…"))
        .accelerator("Cmd+,")
        .build(app)?;
    let quit = MenuItemBuilder::with_id("quit", t("退出 GMPlayer", "Quit GMPlayer"))
        .accelerator("Cmd+Q")
        .build(app)?;
    let application = SubmenuBuilder::new(app, "GMPlayer")
        .about_with_text(t("关于 GMPlayer", "About GMPlayer"), None)
        .separator()
        .item(&settings)
        .separator()
        .services_with_text(t("服务", "Services"))
        .separator()
        .hide_with_text(t("隐藏 GMPlayer", "Hide GMPlayer"))
        .hide_others_with_text(t("隐藏其他", "Hide Others"))
        .show_all_with_text(t("全部显示", "Show All"))
        .separator()
        .item(&quit)
        .build()?;
    let file = SubmenuBuilder::new(app, t("文件", "File"))
        .close_window_with_text(t("关闭窗口", "Close Window"))
        .build()?;
    // Without these items ⌘C, ⌘V and the like do nothing in a web view.
    let edit = SubmenuBuilder::new(app, t("编辑", "Edit"))
        .undo_with_text(t("撤销", "Undo"))
        .redo_with_text(t("重做", "Redo"))
        .separator()
        .cut_with_text(t("剪切", "Cut"))
        .copy_with_text(t("拷贝", "Copy"))
        .paste_with_text(t("粘贴", "Paste"))
        .select_all_with_text(t("全选", "Select All"))
        .build()?;
    let view = SubmenuBuilder::new(app, t("显示", "View"))
        .fullscreen_with_text(t("切换全屏幕", "Toggle Full Screen"))
        .build()?;
    // No shortcuts: a menu takes its keys before a text field does.
    let playback = SubmenuBuilder::new(app, t("播放", "Playback"))
        .text("tray-play-pause", t("播放/暂停", "Play/Pause"))
        .text("tray-prev-track", t("上一首", "Previous"))
        .text("tray-next-track", t("下一首", "Next"))
        .separator()
        .text(
            "tray-cycle-play-mode",
            t("切换播放模式", "Change Play Mode"),
        )
        .text("tray-like-song", t("喜欢/取消喜欢", "Like/Unlike Song"))
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, t("窗口", "Window"))
        .minimize_with_text(t("最小化", "Minimize"))
        .maximize_with_text(t("缩放", "Zoom"))
        .separator()
        .text("main", t("主窗口", "Main Window"))
        .text("mini-player", t("迷你播放器", "Mini Player"))
        .text("desktop-lyrics", t("桌面歌词", "Desktop Lyrics"))
        .separator()
        .bring_all_to_front_with_text(t("前置全部窗口", "Bring All to Front"))
        .build()?;

    MenuBuilder::new(app)
        .items(&[&application, &file, &edit, &view, &playback, &window])
        .build()
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let done = match event.id().as_ref() {
        "quit" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { exit_after_flush(&app).await });
            Ok(())
        }
        "main" => wm::focus_window(app, "main"),
        "settings" => wm::create_window(app, &WindowConfig::settings()),
        "mini-player" => wm::create_window(app, &WindowConfig::mini_player()),
        "desktop-lyrics" => wm::create_window(app, &WindowConfig::desktop_lyrics()),
        // The rest are what the tray popup asks of the main window (`player/communication.ts`).
        command => app.emit(command, ()).map_err(|e| e.to_string()),
    };
    if let Err(e) = done {
        log::warn!("Menu item '{}' failed: {e}", event.id().as_ref());
    }
}

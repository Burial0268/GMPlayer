//! The Jump List of the taskbar button: the app's windows. An item starts the app anew with
//! `--window=<label>`, which the single instance hands to the running one
//! (`manager::on_second_launch`).

use windows::Win32::{
    Globalization::GetUserDefaultUILanguage,
    Storage::EnhancedStorage::PKEY_Title,
    System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize, StructuredStorage::PROPVARIANT,
    },
    UI::Shell::{
        Common::{IObjectArray, IObjectCollection},
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW,
        PropertiesSystem::IPropertyStore,
        ShellLink,
    },
};
use windows::core::{HSTRING, Interface, Result};

use crate::desktop::window::manager::WINDOW_ARG;

/// Label, title in Chinese, title in English. Titles as in the tray popup (`TrayPopup/texts.ts`).
const WINDOWS: [(&str, &str, &str); 3] = [
    ("mini-player", "迷你播放器", "Mini Player"),
    ("desktop-lyrics", "桌面歌词", "Desktop Lyrics"),
    ("settings", "设置", "Settings"),
];

/// On a thread of its own: the shell writes the list to the disk. It keeps it from then on, so
/// this only takes along an executable that moved and a system that changed its language.
pub fn install() {
    std::thread::spawn(|| {
        // SAFETY: balanced below, once `publish` has released its interfaces.
        if let Err(e) = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.ok() {
            log::warn!("No COM for the Jump List: {e}");
            return;
        }
        if let Err(e) = publish() {
            log::warn!("Failed to publish the Jump List: {e}");
        }
        unsafe { CoUninitialize() };
    });
}

/// No `SetAppID`: the app claims no AppUserModelID of its own, so the shell works out the same one
/// here as for the taskbar button. A different one would put the list on a button nobody sees.
fn publish() -> Result<()> {
    let executable = HSTRING::from(std::env::current_exe()?.as_path());
    let chinese = unsafe { GetUserDefaultUILanguage() } & 0x3ff == 0x04;
    unsafe {
        let list: ICustomDestinationList =
            CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
        // What the user removed comes back here. Tasks cannot be removed.
        let _: IObjectArray = list.BeginList(&mut 0)?;

        let tasks: IObjectCollection =
            CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
        for (label, zh, en) in WINDOWS {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.SetPath(&executable)?;
            link.SetArguments(&HSTRING::from(format!("{WINDOW_ARG}{label}")))?;
            link.SetIconLocation(&executable, 0)?;
            // A task without this property is refused.
            let properties: IPropertyStore = link.cast()?;
            let title = PROPVARIANT::from(if chinese { zh } else { en });
            properties.SetValue(&PKEY_Title, &title)?;
            properties.Commit()?;
            tasks.AddObject(&link)?;
        }
        list.AddUserTasks(&tasks)?;
        list.CommitList()
    }
}

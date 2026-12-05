use serde::Serialize;

/// Returns whether the app is running on desktop (non-mobile) targets.
#[tauri::command(rename_all = "snake_case")]
pub fn detect_desktop() -> bool {
    !cfg!(mobile)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopEnvironment {
    pub os: &'static str,
    pub family: &'static str,
    pub desktop: Option<String>,
    pub session_type: Option<String>,
    pub is_mobile: bool,
    pub is_macos: bool,
    pub is_linux: bool,
    pub is_hyprland: bool,
    pub uses_native_traffic_lights: bool,
    /// GNOME's `button-layout` (`"appmenu:minimize,maximize,close"`), so the
    /// DOM window controls take the side and buttons the desktop asks for.
    pub button_layout: Option<String>,
}

/// The computer's name, as the OS shows it, for naming this login among the
/// account's devices on Netease. Android answers through the orientation plugin.
#[tauri::command(rename_all = "snake_case")]
pub fn device_name() -> Option<String> {
    #[cfg(windows)]
    let name = std::env::var("COMPUTERNAME").ok();
    #[cfg(target_os = "macos")]
    let name = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .and_then(|out| String::from_utf8(out.stdout).ok());
    #[cfg(not(any(windows, target_os = "macos")))]
    let name = std::fs::read_to_string("/proc/sys/kernel/hostname").ok();
    name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty())
}

/// Returns platform details needed by the frontend window chrome.
#[tauri::command(rename_all = "snake_case")]
pub fn desktop_environment() -> DesktopEnvironment {
    let desktop = env_first(&[
        "XDG_CURRENT_DESKTOP",
        "XDG_SESSION_DESKTOP",
        "DESKTOP_SESSION",
    ]);
    let session_type = env_first(&["XDG_SESSION_TYPE"]);
    let is_hyprland = cfg!(target_os = "linux")
        && (std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some()
            || contains_hyprland(desktop.as_deref())
            || contains_hyprland(session_type.as_deref()));
    let button_layout = gnome_button_layout(desktop.as_deref());

    DesktopEnvironment {
        os: std::env::consts::OS,
        family: std::env::consts::FAMILY,
        desktop,
        session_type,
        is_mobile: cfg!(mobile),
        is_macos: cfg!(target_os = "macos"),
        is_linux: cfg!(target_os = "linux"),
        is_hyprland,
        uses_native_traffic_lights: cfg!(target_os = "macos") && !cfg!(mobile),
        button_layout,
    }
}

/// Read through `gsettings`, not dconf: dconf answers nothing for a key left at
/// its default, which is most installs. Other desktops keep their own setting
/// (KDE's kwinrc, Cinnamon's and MATE's schemas), and reading GNOME's there
/// would apply a preference the user never set.
#[cfg(all(target_os = "linux", not(mobile)))]
fn gnome_button_layout(desktop: Option<&str>) -> Option<String> {
    if !desktop?.to_ascii_lowercase().contains("gnome") {
        return None;
    }
    let output = std::process::Command::new("gsettings")
        .args(["get", "org.gnome.desktop.wm.preferences", "button-layout"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8(output.stdout).ok()?;
    let value = value.trim().trim_matches('\'');
    (!value.is_empty()).then(|| value.to_string())
}

#[cfg(not(all(target_os = "linux", not(mobile))))]
fn gnome_button_layout(_desktop: Option<&str>) -> Option<String> {
    None
}

fn env_first(keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        let value = std::env::var(key).ok()?.trim().to_string();
        (!value.is_empty()).then_some(value)
    })
}

fn contains_hyprland(value: Option<&str>) -> bool {
    value
        .map(|value| value.to_ascii_lowercase().contains("hyprland"))
        .unwrap_or(false)
}

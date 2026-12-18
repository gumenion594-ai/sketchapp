// Sketchapp's native shell. The drawing app itself is the web code in ../src;
// Tauri wraps it as an installed app for Android and Windows that runs fully offline.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Sketchapp");
}

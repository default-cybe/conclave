fn main() {
    // Listing the app commands makes them deny-by-default, so only the bundled
    // connection page (see capabilities/default.json) can call them. The hub's
    // remote page never gets them, except computer_status, computer_restart, open_settings,
    // update_status, update_install, native_folder_device, pick_folder and the others
    // grant_hub_ipc in src/main.rs lists. The
    // local_hub_* commands start and stop a hub on this computer, so they are
    // the bundled page's only.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_settings",
            "connect",
            "open_hub",
            "set_autostart",
            "computer_status",
            "computer_enable",
            "computer_disable",
            // Reconnect: starts the daemon again, only when the switch is on already
            "computer_restart",
            "open_settings",
            "local_hub_status",
            "local_hub_set",
            "local_hub_retry",
            "local_hub_lan",
            "local_hub_logs",
            "pair_phone",
            "open_remote_access",
            "update_status",
            "update_install",
            "update_auto",
            "terminal_status",
            "terminal_install",
            "terminal_remove",
            "hub_people",
            "login",
            "login_confirm",
            "login_cancel",
            // the hub page reads only the files just dropped on its window (main.rs page_drops)
            "read_dropped",
            // the clipboard on a paste the webview handed over empty (main.rs paste_files)
            "paste_files",
            // text to the clipboard when the webview refused a copy (main.rs copy_text)
            "copy_text",
            // a download or Open in app the webview drops, saved by the app (src/download.rs)
            "save_download",
            "reveal_download",
            "open_download",
            // an https page in the system browser after an await (main.rs open_link)
            "open_link",
            // Dock bounce / taskbar flash and badge while an approval waits (main.rs attention)
            "attention",
            // the native folder picker, only for this computer's own device (main.rs pick_folder)
            "native_folder_device",
            "pick_folder",
            // meeting mode: open and status for the hub page, the rest only for the overlay window
            "meeting_open",
            "meeting_enabled",
            "meeting_status",
            "meeting_start",
            "meeting_pause",
            "meeting_stop",
            "meeting_click_through",
            "meeting_hide",
            "meeting_focusable",
            "meeting_set_height",
            "meeting_displays",
            "meeting_place",
            "meeting_stt_retry",
        ]),
    ))
    .expect("failed to run tauri-build");
}

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri::webview::{PageLoadEvent, PermissionKind, PermissionResponse};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BubblePayload {
  room_id: String,
  title: String,
  preview: String,
  chat_type: String,
}

#[derive(Default)]
struct BubbleState(Mutex<Option<BubblePayload>>);

#[tauri::command]
fn get_chat_bubble(state: State<'_, BubbleState>) -> Option<BubblePayload> {
  state.0.lock().ok().and_then(|payload| payload.clone())
}

#[tauri::command]
async fn show_chat_bubble(
  app: AppHandle,
  state: State<'_, BubbleState>,
  room_id: String,
  title: String,
  preview: String,
  chat_type: String,
) -> Result<bool, String> {
  let payload = BubblePayload {
    room_id,
    title: title.chars().take(100).collect(),
    preview: preview.chars().take(280).collect(),
    chat_type,
  };
  *state.0.lock().map_err(|_| "Bong bóng chat đang bận.".to_string())? = Some(payload.clone());

  let app_for_ui = app.clone();
  let (result_tx, result_rx) = std::sync::mpsc::channel();
  app.run_on_main_thread(move || {
    let result = create_or_show_chat_bubble(app_for_ui, payload);
    let _ = result_tx.send(result);
  }).map_err(|error| error.to_string())?;
  result_rx.recv_timeout(std::time::Duration::from_secs(10))
    .map_err(|_| "Không thể khởi tạo bong bóng chat đúng hạn.".to_string())?
}

fn create_or_show_chat_bubble(app: AppHandle, payload: BubblePayload) -> Result<bool, String> {
  if let Some(window) = app.get_webview_window("chat-bubble") {
    window.emit("sofchat:bubble-update", payload).map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    return Ok(true);
  }

  let (x, y) = app.primary_monitor().ok().flatten().map(|monitor| {
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = (360.0 * scale) as i32;
    let height = (176.0 * scale) as i32;
    (
      ((area.position.x + area.size.width as i32 - width - (20.0 * scale) as i32) as f64) / scale,
      ((area.position.y + area.size.height as i32 - height - (20.0 * scale) as i32) as f64) / scale,
    )
  }).unwrap_or((24.0, 24.0));

  let bubble_app = app.clone();
  let window = WebviewWindowBuilder::new(&app, "chat-bubble", WebviewUrl::App("index.html".into()))
    .title("SOF CHAT")
    .inner_size(360.0, 176.0)
    .position(x, y)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .on_page_load(move |window, page| {
      if window.label() != "chat-bubble" || page.event() != PageLoadEvent::Finished { return; }
      let current = bubble_app.state::<BubbleState>().0.lock().ok().and_then(|payload| payload.clone());
      if let Some(payload) = current {
        let _ = window.emit("sofchat:bubble-update", payload);
      }
    })
    .build()
    .map_err(|error| error.to_string())?;
  let close_target = window.clone();
  window.on_window_event(move |event| {
    if let tauri::WindowEvent::CloseRequested {api, ..} = event {
      api.prevent_close();
      let _ = close_target.hide();
    }
  });
  Ok(true)
}

#[tauri::command]
fn dismiss_chat_bubble(app: AppHandle) {
  if let Some(window) = app.get_webview_window("chat-bubble") {
    let _ = window.hide();
  }
}

#[tauri::command]
fn show_main_window(app: AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .on_permission_request(|webview, kind| {
      if webview.label() != "main" {
        return PermissionResponse::Default;
      }
      match kind {
        PermissionKind::Microphone
        | PermissionKind::Camera
        | PermissionKind::Geolocation
        | PermissionKind::Notifications => PermissionResponse::Allow,
        _ => PermissionResponse::Default,
      }
    })
    .manage(BubbleState::default())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_fs::init())
    .setup(|app| {
      use tauri::{
        Manager, WindowEvent,
        menu::{Menu, MenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
      };

      let show_item = MenuItem::with_id(app, "show", "Mở SOF CHAT", true, None::<&str>)?;
      let quit_item = MenuItem::with_id(app, "quit", "Thoát SOF CHAT", true, None::<&str>)?;
      let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

      TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("default tray icon is configured").clone())
        .tooltip("SOF CHAT đang chạy nền")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
          "show" => show_main_window(app.clone()),
          "quit" => app.exit(0),
          _ => {}
        })
        .on_tray_icon_event(|tray, event| {
          if matches!(event, TrayIconEvent::Click {button: MouseButton::Left, button_state: MouseButtonState::Up, ..}) {
            show_main_window(tray.app_handle().clone());
          }
        })
        .build(app)?;

      if let Some(window) = app.get_webview_window("main") {
        let close_target = window.clone();
        window.on_window_event(move |event| {
          if let WindowEvent::CloseRequested {api, ..} = event {
            api.prevent_close();
            let _ = close_target.hide();
          }
        });
      }

      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_chat_bubble,
      show_chat_bubble,
      dismiss_chat_bubble,
      show_main_window
    ])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

mod api;
mod export;
mod kept;
mod parsed;
mod record;
mod replays;
mod site;
mod sound;
mod work;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .manage(api::Http::new().expect("error while setting up the network"))
    .manage(replays::Download::default())
    .manage(record::Recorder::default())
    .manage(export::Exporter::default())
    .register_asynchronous_uri_scheme_protocol("replay", |context, request, responder| {
      // Only the app's own page: the sign-in window shows other people's.
      if context.webview_label() != "main" {
        return responder.respond(replays::refuse());
      }
      tauri::async_runtime::spawn_blocking(move || responder.respond(replays::serve(&request)));
    })
    .register_asynchronous_uri_scheme_protocol("view", |context, request, responder| {
      if context.webview_label() != "main" {
        return responder.respond(replays::refuse());
      }
      let app = context.app_handle().clone();
      tauri::async_runtime::spawn_blocking(move || responder.respond(record::serve(&app, &request)));
    })
    .invoke_handler(tauri::generate_handler![
      api::assets,
      api::find_players,
      api::match_started,
      api::player_matches,
      export::cancel_export,
      export::finish_export,
      export::show_export,
      export::start_export,
      export::write_export,
      kept::load_kept,
      kept::save_kept,
      parsed::games_without_replay,
      parsed::load_parsed,
      parsed::save_parsed,
      record::cancel_recording,
      record::join_view,
      record::joinable_views,
      record::list_recorded,
      record::list_views,
      record::record_views,
      replays::cancel_download,
      replays::download_replay,
      replays::has_replay,
      replays::list_replays,
      site::site_game_teams,
      site::site_norms,
      site::site_series,
      site::site_sign_in,
      site::site_team_games,
      site::site_teams,
      site::site_tournaments,
      work::load_work,
      work::save_work,
    ])
    .setup(|app| {
      replays::sweep();
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let tauri::RunEvent::Exit = event {
        app.state::<record::Recorder>().stop();
        app.state::<export::Exporter>().stop();
        replays::close(app);
      }
    });
}

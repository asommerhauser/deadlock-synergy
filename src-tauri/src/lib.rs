mod api;
mod kept;
mod parsed;
mod replays;
mod site;
mod work;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .manage(api::Http::new().expect("error while setting up the network"))
    .manage(replays::Download::default())
    .register_asynchronous_uri_scheme_protocol("replay", |context, request, responder| {
      // Only the app's own page: the sign-in window shows other people's.
      if context.webview_label() != "main" {
        return responder.respond(replays::refuse());
      }
      tauri::async_runtime::spawn_blocking(move || responder.respond(replays::serve(&request)));
    })
    .invoke_handler(tauri::generate_handler![
      api::assets,
      api::find_players,
      api::player_matches,
      kept::load_kept,
      kept::save_kept,
      parsed::games_without_replay,
      parsed::load_parsed,
      parsed::save_parsed,
      replays::cancel_download,
      replays::download_replay,
      replays::has_replay,
      replays::list_replays,
      site::site_norms,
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
        replays::close(app);
      }
    });
}

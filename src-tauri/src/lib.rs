use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

pub struct DbState(pub Mutex<Connection>);

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SearchRecord {
    pub id: String,
    pub name: String,
    pub status: String,
    pub updated_at: String,
    pub payload: String,
}

fn get_db_path(app: &AppHandle) -> PathBuf {
    let app_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    fs::create_dir_all(&app_dir).ok();
    app_dir.join("liza_coordinator.db")
}

#[tauri::command]
fn load_searches_from_db(state: State<'_, DbState>) -> Result<Vec<SearchRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, name, status, updated_at, payload FROM searches ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;

    let iter = stmt
        .query_map([], |row| {
            Ok(SearchRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                status: row.get(2)?,
                updated_at: row.get(3)?,
                payload: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for item in iter {
        if let Ok(rec) = item {
            list.push(rec);
        }
    }
    Ok(list)
}

#[tauri::command]
fn save_search_to_db(record: SearchRecord, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO searches (id, name, status, updated_at, payload)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            status = excluded.status,
            updated_at = excluded.updated_at,
            payload = excluded.payload",
        params![record.id, record.name, record.status, record.updated_at, record.payload],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn delete_search_from_db(id: String, state: State<'_, DbState>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM searches WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let db_path = get_db_path(app.handle());
            let conn = Connection::open(db_path).expect("Failed to open SQLite database");
            conn.execute(
                "CREATE TABLE IF NOT EXISTS searches (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    status TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    payload TEXT NOT NULL
                )",
                [],
            )
            .expect("Failed to initialize database tables");

            app.manage(DbState(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_searches_from_db,
            save_search_to_db,
            delete_search_from_db
        ])
        .run(tauri::generate_context!())
        .expect("Error while running LizaSearchAssistant");
}
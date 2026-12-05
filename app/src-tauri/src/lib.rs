//! Farol desktop: Tauri commands over farol-core. One vault open at a time; the index and the embedding model load in
//! the background so the notes are usable at once. The model is shared by every vault (app data dir).
use farol_core::embed::{Embedder, HashEmbedder, LocalEmbedder};
use farol_core::index::Index;
use farol_core::okf::{self, Trust};
use farol_core::search::{self, Hit, Mode};
use farol_core::vault::Vault;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};

struct Engine {
    vault: Vault,
    index: Index,
    embedder: Arc<dyn Embedder>,
}

#[derive(Default)]
struct App {
    engine: Mutex<Option<Engine>>,
}

type Res<T> = Result<T, String>;

fn with<T>(app: &State<App>, f: impl FnOnce(&mut Engine) -> Res<T>) -> Res<T> {
    let mut g = app.engine.lock().map_err(|_| "busy".to_string())?;
    f(g.as_mut().ok_or("no vault open")?)
}

/// Who writes by hand on this machine: `human:<os user>`.
fn author() -> String {
    let user = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_else(|_| "me".into());
    format!("human:{}", user.to_lowercase().replace(' ', "-"))
}

fn today() -> String {
    farol_core::now().format("%Y-%m-%d").to_string()
}

fn config_file(handle: &tauri::AppHandle) -> Res<PathBuf> {
    let dir = handle.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("last-vault.txt"))
}

#[derive(Serialize)]
struct VaultInfo {
    root: String,
    notes: usize,
    author: String,
}

#[tauri::command]
fn last_vault(handle: tauri::AppHandle) -> Option<String> {
    std::fs::read_to_string(config_file(&handle).ok()?).ok().filter(|p| PathBuf::from(p.trim()).is_dir()).map(|p| p.trim().into())
}

/// Opens a vault with the model-free embedder right away, then swaps in the real model when it is ready.
#[tauri::command]
fn open_vault(handle: tauri::AppHandle, app: State<App>, path: String) -> Res<VaultInfo> {
    let vault = Vault::open(&path)?;
    let index = Index::open(&vault)?;
    let notes = vault.notes().len();
    let _ = std::fs::write(config_file(&handle)?, &path);
    *app.engine.lock().map_err(|_| "busy")? = Some(Engine { vault, index, embedder: Arc::new(HashEmbedder::default()) });
    let h = handle.clone();
    let opened = path.clone();
    let models = handle.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::thread::spawn(move || {
        let _ = h.emit("index", "loading the model");
        let result = LocalEmbedder::new(models).and_then(|m| {
            let m: Arc<dyn Embedder> = Arc::new(m);
            let state = h.state::<App>();
            let mut g = state.engine.lock().map_err(|_| "busy".to_string())?;
            let e = g.as_mut().ok_or("closed")?;
            if e.vault.root != std::path::Path::new(&opened) {
                return Ok(());
            }
            e.embedder = m;
            let r = e.index.sync(&e.vault, e.embedder.as_ref())?;
            let _ = h.emit("index", format!("ready · {} notes, {} chunks", r.added + r.updated + r.unchanged, e.index.stats().1));
            Ok(())
        });
        if let Err(err) = result {
            let _ = h.emit("index", format!("offline search only ({err})"));
        }
    });
    Ok(VaultInfo { root: path, notes, author: author() })
}

#[derive(Serialize)]
struct NoteItem {
    path: String,
    #[serde(rename = "type")]
    kind: String,
    status: String,
    trust: Trust,
}

#[tauri::command]
fn list_notes(app: State<App>) -> Res<Vec<NoteItem>> {
    with(&app, |e| {
        Ok(e.vault
            .notes()
            .into_iter()
            .map(|path| {
                let o = okf::parse(&e.vault.read(&path).unwrap_or_default());
                NoteItem { path, kind: o.kind.clone(), status: o.status.clone(), trust: okf::trust(&o) }
            })
            .collect())
    })
}

#[tauri::command]
fn read_note(app: State<App>, path: String) -> Res<String> {
    with(&app, |e| e.vault.read(&path))
}

/// New notes are born in OKF (type from the folder, written by this person today).
#[tauri::command]
fn write_note(app: State<App>, path: String, text: String, create: bool) -> Res<()> {
    with(&app, |e| {
        let text = if create { okf::ensure(&text, &path, &author(), &today()).unwrap_or(text) } else { text };
        e.vault.write(&path, &text, create)
    })
}

#[tauri::command]
fn search_notes(app: State<App>, query: String, limit: Option<usize>) -> Res<Vec<Hit>> {
    with(&app, |e| {
        e.index.sync(&e.vault, e.embedder.as_ref())?;
        search::search(&e.vault, &e.index, e.embedder.as_ref(), &query, Mode::HybridTrust, limit.unwrap_or(12), farol_core::now())
    })
}

#[derive(Serialize)]
struct Meta {
    okf: okf::Okf,
    trust: Trust,
    stale: bool,
    links: Vec<String>,
    backlinks: Vec<String>,
    problems: Vec<String>,
}

#[tauri::command]
fn note_meta(app: State<App>, path: String) -> Res<Meta> {
    with(&app, |e| {
        let text = e.vault.read(&path)?;
        let o = okf::parse(&text);
        let notes = e.vault.notes();
        Ok(Meta {
            trust: okf::trust(&o),
            stale: okf::stale(&o, farol_core::now()),
            links: farol_core::vault::links(&text).iter().filter_map(|t| e.vault.resolve_link(&path, t, &notes)).collect(),
            backlinks: e.vault.backlinks(&path),
            problems: okf::problems(&text),
            okf: o,
        })
    })
}

/// "I reviewed this": a `verified` event by this person, now.
#[tauri::command]
fn verify_note(app: State<App>, path: String) -> Res<String> {
    with(&app, |e| {
        let now = farol_core::now().to_rfc3339_opts(chrono_secs(), false);
        let text = okf::verify(&e.vault.read(&path)?, &path, &author(), &now);
        e.vault.write(&path, &text, false)?;
        Ok(text)
    })
}

fn chrono_secs() -> farol_core::chrono::SecondsFormat {
    farol_core::chrono::SecondsFormat::Secs
}

#[derive(Serialize)]
struct Graph {
    nodes: Vec<NoteItem>,
    edges: Vec<(String, String)>,
}

#[tauri::command]
fn graph(app: State<App>) -> Res<Graph> {
    let nodes = list_notes(app.clone())?;
    with(&app, |e| {
        let notes = e.vault.notes();
        let mut edges: Vec<(String, String)> = e
            .vault
            .edges()
            .into_iter()
            .filter_map(|x| e.vault.resolve_link(&x.from, &x.to, &notes).map(|to| (x.from, to)))
            .filter(|(a, b)| a != b)
            .collect();
        edges.sort();
        edges.dedup();
        Ok(Graph { nodes, edges })
    })
}

/// What agents proposed and nobody reviewed yet.
#[tauri::command]
fn review_queue(app: State<App>) -> Res<Vec<NoteItem>> {
    Ok(list_notes(app)?.into_iter().filter(|n| n.status == "draft" && n.trust == Trust::None).collect())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(App::default())
        .invoke_handler(tauri::generate_handler![
            last_vault,
            open_vault,
            list_notes,
            read_note,
            write_note,
            search_notes,
            note_meta,
            verify_note,
            graph,
            review_queue
        ])
        .run(tauri::generate_context!())
        .expect("error while running Farol");
}

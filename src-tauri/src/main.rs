#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const WORKSPACE_STATE_FILE: &str = "workspace-state.json";
const APP_SETTINGS_FILE: &str = "app-settings.json";

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct TextSnippet {
    id: String,
    path: String,
    language: String,
    content: String,
    truncated: bool,
    char_count: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct FolderSnapshot {
    root_name: String,
    file_count: usize,
    included_file_count: usize,
    ignored_count: usize,
    captured_at: String,
    tree: String,
    snippets: Vec<TextSnippet>,
    ignored_examples: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ClipboardImage {
    id: String,
    name: String,
    mime_type: String,
    data_url: String,
    width: usize,
    height: usize,
    size: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct PromptSession {
    id: String,
    title: String,
    goal: String,
    output_requirement: String,
    manual_text: String,
    additional_notes: String,
    clipboard_text: String,
    clipboard_images: Vec<ClipboardImage>,
    folder_snapshot: Option<FolderSnapshot>,
    model_target: String,
    output_tone: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Default, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct WorkspaceState {
    sessions: Vec<PromptSession>,
    active_session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct ModelIntegrationSettings {
    provider: String,
    base_url: String,
    request_path: String,
    model: String,
    api_key: String,
    save_api_key: bool,
    temperature: f64,
    max_output_tokens: usize,
    timeout_ms: usize,
    system_prompt_prefix: String,
    debug_prompt: String,
    include_session_context: bool,
    include_images: bool,
    extra_headers_json: String,
    extra_body_json: String,
}

impl Default for ModelIntegrationSettings {
    fn default() -> Self {
        Self {
            provider: "openai-compatible".to_string(),
            base_url: "https://api.openai.com".to_string(),
            request_path: "/v1/chat/completions".to_string(),
            model: String::new(),
            api_key: String::new(),
            save_api_key: false,
            temperature: 0.3,
            max_output_tokens: 1024,
            timeout_ms: 45_000,
            system_prompt_prefix:
                "你将收到一个已经整理好的创作者上下文工作包。请先理解上下文，再给最小闭环答案。".to_string(),
            debug_prompt: "请先确认你已经收到上下文，并用不超过 80 字概括你会如何处理这个任务。".to_string(),
            include_session_context: true,
            include_images: true,
            extra_headers_json: "{}".to_string(),
            extra_body_json: "{}".to_string(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct AppSettings {
    operator_name: String,
    include_file_tree: bool,
    include_timestamp: bool,
    snippet_char_limit: usize,
    max_snippets: usize,
    model_integration: ModelIntegrationSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            operator_name: String::new(),
            include_file_tree: true,
            include_timestamp: true,
            snippet_char_limit: 2400,
            max_snippets: 6,
            model_integration: ModelIntegrationSettings::default(),
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
struct DebugHttpRequest {
    method: String,
    url: String,
    headers: BTreeMap<String, String>,
    body: String,
    timeout_ms: usize,
}

#[derive(Debug, Default, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
struct DebugHttpResponse {
    ok: bool,
    status: u16,
    duration_ms: u64,
    headers: BTreeMap<String, String>,
    body: String,
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

fn workspace_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join(WORKSPACE_STATE_FILE))
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join(APP_SETTINGS_FILE))
}

fn read_json_or_default<T>(path: &Path) -> Result<T, String>
where
    T: for<'de> Deserialize<'de> + Default,
{
    if !path.exists() {
        return Ok(T::default());
    }

    let content = fs::read_to_string(path).map_err(|error| error.to_string())?;
    serde_json::from_str(&content).map_err(|error| error.to_string())
}

fn write_json<T>(path: &Path, value: &T) -> Result<(), String>
where
    T: Serialize,
{
    let content = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    fs::write(path, content).map_err(|error| error.to_string())
}

fn clamp(value: usize, min: usize, max: usize) -> usize {
    value.max(min).min(max)
}

fn clamp_f64(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn provider_default_base_url(provider: &str) -> &'static str {
    match provider {
        "anthropic" => "https://api.anthropic.com",
        "gemini" => "https://generativelanguage.googleapis.com",
        _ => "https://api.openai.com",
    }
}

fn provider_default_request_path(provider: &str) -> &'static str {
    match provider {
        "anthropic" => "/v1/messages",
        "gemini" => "/v1beta/models/{model}:generateContent?key={apiKey}",
        _ => "/v1/chat/completions",
    }
}

fn sanitize_snippet(snippet: TextSnippet) -> Option<TextSnippet> {
    if snippet.id.trim().is_empty() || snippet.path.trim().is_empty() || snippet.content.trim().is_empty() {
        return None;
    }

    Some(TextSnippet {
        id: snippet.id.trim().to_string(),
        path: snippet.path.trim().to_string(),
        language: if snippet.language.trim().is_empty() {
            "text".to_string()
        } else {
            snippet.language.trim().to_string()
        },
        content: snippet.content,
        truncated: snippet.truncated,
        char_count: snippet.char_count,
    })
}

fn sanitize_folder_snapshot(snapshot: FolderSnapshot) -> FolderSnapshot {
    FolderSnapshot {
        root_name: if snapshot.root_name.trim().is_empty() {
            "workspace".to_string()
        } else {
            snapshot.root_name.trim().to_string()
        },
        file_count: snapshot.file_count,
        included_file_count: snapshot.included_file_count,
        ignored_count: snapshot.ignored_count,
        captured_at: snapshot.captured_at,
        tree: snapshot.tree.trim().to_string(),
        snippets: snapshot
            .snippets
            .into_iter()
            .filter_map(sanitize_snippet)
            .collect(),
        ignored_examples: snapshot
            .ignored_examples
            .into_iter()
            .filter(|entry| !entry.trim().is_empty())
            .map(|entry| entry.trim().to_string())
            .take(10)
            .collect(),
    }
}

fn sanitize_clipboard_image(image: ClipboardImage) -> Option<ClipboardImage> {
    if image.id.trim().is_empty() || image.data_url.trim().is_empty() {
        return None;
    }

    Some(ClipboardImage {
        id: image.id.trim().to_string(),
        name: if image.name.trim().is_empty() {
            "clipboard-image".to_string()
        } else {
            image.name.trim().to_string()
        },
        mime_type: if image.mime_type.trim().is_empty() {
            "image/png".to_string()
        } else {
            image.mime_type.trim().to_string()
        },
        data_url: image.data_url,
        width: image.width,
        height: image.height,
        size: image.size,
    })
}

fn sanitize_session(session: PromptSession) -> Option<PromptSession> {
    if session.id.trim().is_empty() {
        return None;
    }

    Some(PromptSession {
        id: session.id.trim().to_string(),
        title: if session.title.trim().is_empty() {
            "未命名会话".to_string()
        } else {
            session.title.trim().to_string()
        },
        goal: session.goal.trim().to_string(),
        output_requirement: session.output_requirement.trim().to_string(),
        manual_text: session.manual_text.trim().to_string(),
        additional_notes: session.additional_notes.trim().to_string(),
        clipboard_text: session.clipboard_text.trim().to_string(),
        clipboard_images: session
            .clipboard_images
            .into_iter()
            .filter_map(sanitize_clipboard_image)
            .collect(),
        folder_snapshot: session.folder_snapshot.map(sanitize_folder_snapshot),
        model_target: match session.model_target.as_str() {
            "codex" | "claude" | "gemini" => session.model_target,
            _ => "universal".to_string(),
        },
        output_tone: match session.output_tone.as_str() {
            "precise" => "precise".to_string(),
            _ => "action".to_string(),
        },
        created_at: session.created_at,
        updated_at: session.updated_at,
    })
}

fn sanitize_workspace_state(state: WorkspaceState) -> WorkspaceState {
    let mut sessions: Vec<PromptSession> = state
        .sessions
        .into_iter()
        .filter_map(sanitize_session)
        .collect();

    sessions.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));

    let active_session_id = state
        .active_session_id
        .filter(|id| sessions.iter().any(|session| session.id == *id))
        .or_else(|| sessions.first().map(|session| session.id.clone()));

    WorkspaceState {
        sessions,
        active_session_id,
    }
}

fn sanitize_model_integration(settings: ModelIntegrationSettings) -> ModelIntegrationSettings {
    let provider = match settings.provider.trim() {
        "anthropic" => "anthropic",
        "gemini" => "gemini",
        _ => "openai-compatible",
    }
    .to_string();

    let api_key = if settings.save_api_key {
        settings.api_key.trim().to_string()
    } else {
        String::new()
    };

    ModelIntegrationSettings {
        provider: provider.clone(),
        base_url: if settings.base_url.trim().is_empty() {
            provider_default_base_url(&provider).to_string()
        } else {
            settings.base_url.trim().to_string()
        },
        request_path: if settings.request_path.trim().is_empty() {
            provider_default_request_path(&provider).to_string()
        } else {
            settings.request_path.trim().to_string()
        },
        model: settings.model.trim().to_string(),
        api_key,
        save_api_key: settings.save_api_key,
        temperature: (clamp_f64(settings.temperature, 0.0, 2.0) * 100.0).round() / 100.0,
        max_output_tokens: clamp(settings.max_output_tokens, 64, 32_768),
        timeout_ms: clamp(settings.timeout_ms, 3_000, 180_000),
        system_prompt_prefix: if settings.system_prompt_prefix.trim().is_empty() {
            ModelIntegrationSettings::default().system_prompt_prefix
        } else {
            settings.system_prompt_prefix.trim().to_string()
        },
        debug_prompt: if settings.debug_prompt.trim().is_empty() {
            ModelIntegrationSettings::default().debug_prompt
        } else {
            settings.debug_prompt.trim().to_string()
        },
        include_session_context: settings.include_session_context,
        include_images: settings.include_images,
        extra_headers_json: if settings.extra_headers_json.trim().is_empty() {
            "{}".to_string()
        } else {
            settings.extra_headers_json.trim().to_string()
        },
        extra_body_json: if settings.extra_body_json.trim().is_empty() {
            "{}".to_string()
        } else {
            settings.extra_body_json.trim().to_string()
        },
    }
}

fn sanitize_settings(settings: AppSettings) -> AppSettings {
    AppSettings {
        operator_name: settings.operator_name.trim().to_string(),
        include_file_tree: settings.include_file_tree,
        include_timestamp: settings.include_timestamp,
        snippet_char_limit: clamp(settings.snippet_char_limit, 600, 12000),
        max_snippets: clamp(settings.max_snippets, 1, 20),
        model_integration: sanitize_model_integration(settings.model_integration),
    }
}

#[tauri::command]
fn load_workspace_state(app: AppHandle) -> Result<WorkspaceState, String> {
    let path = workspace_state_path(&app)?;
    let state: WorkspaceState = read_json_or_default(&path)?;
    Ok(sanitize_workspace_state(state))
}

#[tauri::command]
fn save_workspace_state(app: AppHandle, state: WorkspaceState) -> Result<WorkspaceState, String> {
    let path = workspace_state_path(&app)?;
    let sanitized = sanitize_workspace_state(state);
    write_json(&path, &sanitized)?;
    Ok(sanitized)
}

#[tauri::command]
fn load_app_settings(app: AppHandle) -> Result<AppSettings, String> {
    let path = settings_path(&app)?;
    let settings: AppSettings = read_json_or_default(&path)?;
    Ok(sanitize_settings(settings))
}

#[tauri::command]
fn save_app_settings(app: AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let path = settings_path(&app)?;
    let sanitized = sanitize_settings(settings);
    write_json(&path, &sanitized)?;
    Ok(sanitized)
}

#[tauri::command]
async fn debug_http_request(request: DebugHttpRequest) -> Result<DebugHttpResponse, String> {
    let url = request.url.trim();
    if url.is_empty() {
        return Err("请求 URL 不能为空".to_string());
    }

    let method_text = if request.method.trim().is_empty() {
        "POST".to_string()
    } else {
        request.method.trim().to_uppercase()
    };

    let method = reqwest::Method::from_bytes(method_text.as_bytes()).map_err(|error| error.to_string())?;
    let timeout_ms = clamp(request.timeout_ms, 3_000, 180_000) as u64;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|error| error.to_string())?;

    let mut builder = client.request(method, url);
    for (key, value) in request.headers.iter() {
        if key.trim().is_empty() {
            continue;
        }
        builder = builder.header(key.trim(), value);
    }

    let started = Instant::now();
    let response = builder
        .body(request.body)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    let status = response.status();
    let headers = response
        .headers()
        .iter()
        .map(|(key, value)| {
            (
                key.to_string(),
                value.to_str().unwrap_or_default().to_string(),
            )
        })
        .collect::<BTreeMap<_, _>>();
    let body = response.text().await.map_err(|error| error.to_string())?;

    Ok(DebugHttpResponse {
        ok: status.is_success(),
        status: status.as_u16(),
        duration_ms: started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
        headers,
        body,
    })
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_workspace_state,
            save_workspace_state,
            load_app_settings,
            save_app_settings,
            debug_http_request
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demo_session() -> PromptSession {
        PromptSession {
            id: "session-1".to_string(),
            title: "Creator Context Studio".to_string(),
            goal: "整理目录并生成 Prompt".to_string(),
            output_requirement: "输出方案与验证步骤".to_string(),
            manual_text: "补充上下文说明".to_string(),
            additional_notes: "输出中文".to_string(),
            clipboard_text: "来自剪贴板的文本".to_string(),
            clipboard_images: vec![],
            folder_snapshot: None,
            model_target: "codex".to_string(),
            output_tone: "action".to_string(),
            created_at: "2026-03-25T01:00:00.000Z".to_string(),
            updated_at: "2026-03-25T02:00:00.000Z".to_string(),
        }
    }

    #[test]
    fn sanitize_workspace_state_keeps_valid_sessions() {
        let state = WorkspaceState {
            sessions: vec![demo_session()],
            active_session_id: Some("session-1".to_string()),
        };

        let sanitized = sanitize_workspace_state(state);
        assert_eq!(sanitized.sessions.len(), 1);
        assert_eq!(sanitized.active_session_id.as_deref(), Some("session-1"));
    }

    #[test]
    fn sanitize_workspace_state_falls_back_to_first_session() {
        let state = WorkspaceState {
            sessions: vec![demo_session()],
            active_session_id: Some("missing".to_string()),
        };

        let sanitized = sanitize_workspace_state(state);
        assert_eq!(sanitized.active_session_id.as_deref(), Some("session-1"));
    }

    #[test]
    fn sanitize_settings_clamps_limits() {
        let sanitized = sanitize_settings(AppSettings {
            operator_name: "  Alice  ".to_string(),
            include_file_tree: true,
            include_timestamp: false,
            snippet_char_limit: 99,
            max_snippets: 999,
            model_integration: ModelIntegrationSettings::default(),
        });

        assert_eq!(sanitized.operator_name, "Alice");
        assert_eq!(sanitized.snippet_char_limit, 600);
        assert_eq!(sanitized.max_snippets, 20);
        assert!(!sanitized.include_timestamp);
    }

    #[test]
    fn sanitize_model_integration_drops_api_key_when_not_persisted() {
        let sanitized = sanitize_model_integration(ModelIntegrationSettings {
            api_key: "  secret-key  ".to_string(),
            save_api_key: false,
            ..ModelIntegrationSettings::default()
        });

        assert_eq!(sanitized.api_key, "");
        assert!(!sanitized.save_api_key);
    }

    #[test]
    fn sanitize_model_integration_applies_provider_defaults() {
        let sanitized = sanitize_model_integration(ModelIntegrationSettings {
            provider: "gemini".to_string(),
            base_url: " ".to_string(),
            request_path: " ".to_string(),
            ..ModelIntegrationSettings::default()
        });

        assert_eq!(sanitized.base_url, "https://generativelanguage.googleapis.com");
        assert_eq!(
            sanitized.request_path,
            "/v1beta/models/{model}:generateContent?key={apiKey}"
        );
    }
}

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    fal_conversation_id TEXT UNIQUE,
    fal_pending_input TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    context_image_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (chat_id, id),
    FOREIGN KEY (chat_id, context_image_id) REFERENCES images(chat_id, id)
);

CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK (number > 0),
    result_message_id INTEGER UNIQUE,
    parent_image_id INTEGER,
    fal_artifact_id TEXT,
    file_path TEXT NOT NULL UNIQUE,
    model_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (chat_id, id),
    UNIQUE (chat_id, number),
    FOREIGN KEY (chat_id, result_message_id) REFERENCES messages(chat_id, id),
    FOREIGN KEY (chat_id, parent_image_id) REFERENCES images(chat_id, id)
);

CREATE INDEX IF NOT EXISTS chats_by_user ON chats(user_id, id);
CREATE INDEX IF NOT EXISTS messages_by_image_context ON messages(chat_id, context_image_id, id);

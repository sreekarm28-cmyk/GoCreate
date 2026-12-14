CREATE TABLE IF NOT EXISTS profiles (
    id           INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    email        TEXT,
    bio          TEXT,
    avatar_path  TEXT
);

CREATE TABLE IF NOT EXISTS conversations (
    id         INTEGER PRIMARY KEY,
    profile_id INTEGER NOT NULL REFERENCES profiles(id),
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS accounts (
    profile_id    INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    email         TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    profile_id INTEGER NOT NULL REFERENCES accounts(profile_id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS images (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    image_number    INTEGER NOT NULL CHECK (image_number > 0),
    parent_number   INTEGER,
    file_path       TEXT NOT NULL,
    prompt          TEXT NOT NULL,
    context         TEXT NOT NULL,
    model_id        TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (conversation_id, image_number),
    FOREIGN KEY (conversation_id, parent_number)
        REFERENCES images(conversation_id, image_number)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content         TEXT NOT NULL DEFAULT '',
    image_number    INTEGER,
    created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (conversation_id, image_number)
        REFERENCES images(conversation_id, image_number)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS messages_by_conversation
    ON messages(conversation_id, id);

CREATE INDEX IF NOT EXISTS conversations_by_profile
    ON conversations(profile_id, id);

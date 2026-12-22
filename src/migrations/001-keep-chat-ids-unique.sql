CREATE TABLE new_chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    fal_conversation_id TEXT UNIQUE,
    fal_pending_input TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO new_chats (id, user_id, title, fal_conversation_id, fal_pending_input, created_at)
SELECT id, user_id, title, fal_conversation_id, fal_pending_input, created_at FROM chats;

DROP TABLE chats;
ALTER TABLE new_chats RENAME TO chats;

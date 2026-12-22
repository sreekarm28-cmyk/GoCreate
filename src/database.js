import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const dataDirectory = new URL('../data/', import.meta.url);

export function openDatabase() {
  mkdirSync(dataDirectory, { recursive: true });
  const path = fileURLToPath(new URL('gocreate-agent.sqlite', dataDirectory));
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    const existing = database.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'chats'").get();
    if (existing && !/\bAUTOINCREMENT\b/i.test(existing.sql)) {
      const migration = new URL('migrations/001-keep-chat-ids-unique.sql', import.meta.url);
      database.exec(readFileSync(migration, 'utf8'));
      if (database.prepare('PRAGMA foreign_key_check').get()) throw new Error('Chat migration failed the foreign key check.');
    }
    database.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'));
    database.exec('COMMIT; PRAGMA foreign_keys = ON;');
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function deleteConversation(database, profileId, conversationId) {
  database.exec('BEGIN IMMEDIATE;');
  try {
    const images = database.prepare(`
      SELECT images.file_path FROM images JOIN chats ON chats.id = images.chat_id
      WHERE chats.id = ? AND chats.user_id = ?
    `).all(conversationId, profileId);
    const { changes } = database.prepare('DELETE FROM chats WHERE id = ? AND user_id = ?')
      .run(conversationId, profileId);
    database.exec('COMMIT;');
    return changes ? images.map(image => image.file_path) : null;
  } catch (error) {
    database.exec('ROLLBACK;');
    throw error;
  }
}

export function saveTurn(database, {
  profileId, conversationId, prompt, modelId, imageUrl, parentNumber = null, uploadedImageUrl = null,
  reply, falConversationId, falArtifactId = null, pending = null,
}) {
  database.exec('BEGIN IMMEDIATE;');
  try {
    if (conversationId === null) {
      conversationId = database.prepare('INSERT INTO chats (user_id, title) VALUES (?, ?)')
        .run(profileId, prompt.trim()).lastInsertRowid;
    }
    const chat = database.prepare('SELECT id FROM chats WHERE id = ? AND user_id = ?').get(conversationId, profileId);
    if (!chat) throw new Error('Chat not found.');

    const insertMessage = database.prepare('INSERT INTO messages (chat_id, role, content) VALUES (?, ?, ?)');
    const insertImage = database.prepare(`
      INSERT INTO images (chat_id, number, result_message_id, parent_image_id, file_path, model_id, fal_artifact_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING id, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt
    `);
    let { number } = database.prepare(
      'SELECT COALESCE(MAX(number), 0) + 1 AS number FROM images WHERE chat_id = ?',
    ).get(chat.id);
    let parentId = null;
    if (parentNumber !== null) {
      const parent = database.prepare('SELECT id FROM images WHERE chat_id = ? AND number = ?').get(chat.id, parentNumber);
      if (!parent) throw new Error('The selected image was not found in this chat.');
      parentId = parent.id;
    }
    let uploadedImage;
    if (uploadedImageUrl) {
      const { id, createdAt } = insertImage.get(chat.id, number, null, null, uploadedImageUrl, 'uploaded', null);
      uploadedImage = { number, url: uploadedImageUrl, createdAt, mode: 'Uploaded image' };
      parentId = id;
      parentNumber = number++;
    }
    database.prepare('UPDATE chats SET fal_conversation_id = ?, fal_pending_input = ? WHERE id = ?')
      .run(falConversationId, pending ? JSON.stringify({ ...pending, parentNumber }) : null, chat.id);

    insertMessage.run(chat.id, 'user', prompt);
    const messageId = insertMessage.run(chat.id, 'assistant', reply).lastInsertRowid;
    if (!imageUrl) {
      database.exec('COMMIT;');
      return { conversationId, reply, uploadedImage };
    }
    const previousMessageId = database.prepare(
      'SELECT COALESCE(MAX(result_message_id), 0) AS id FROM images WHERE chat_id = ?',
    ).get(chat.id).id;
    const { id, createdAt } = insertImage.get(chat.id, number, messageId, parentId, imageUrl, modelId, falArtifactId);
    database.prepare(`UPDATE messages SET context_image_id = ?
      WHERE chat_id = ? AND id > ? AND id <= ? AND context_image_id IS NULL
    `).run(id, chat.id, previousMessageId, messageId);
    database.exec('COMMIT;');
    return { conversationId, number, createdAt, uploadedImage, parentNumber, reply };
  } catch (error) {
    database.exec('ROLLBACK;');
    throw error;
  }
}

export function loadConversations(database, profileId) {
  const chats = database.prepare('SELECT id, title, fal_pending_input FROM chats WHERE user_id = ? ORDER BY id DESC').all(profileId);
  const imagesForChat = database.prepare(`
    SELECT image.number, image.file_path AS url, parent.number AS parent, image.model_id AS model,
           image.result_message_id AS messageId, strftime('%Y-%m-%dT%H:%M:%SZ', image.created_at) AS createdAt
    FROM images AS image LEFT JOIN images AS parent ON parent.id = image.parent_image_id
    WHERE image.chat_id = ? ORDER BY image.number
  `);
  const messagesForChat = database.prepare('SELECT id, role, content FROM messages WHERE chat_id = ? ORDER BY id');
  return chats.map(chat => {
    const byMessage = new Map();
    const images = imagesForChat.all(chat.id).map(({ number, url, parent, model, messageId, createdAt }) => {
      const image = {
        number, url, createdAt,
        mode: model === 'uploaded' ? 'Uploaded image' : parent === null ? 'New image' : `Edit of Image ${parent}`,
        feedback: model,
      };
      if (messageId !== null) byMessage.set(messageId, image);
      return image;
    });
    const messages = messagesForChat.all(chat.id).map(({ id, role, content }) =>
      ({ role, text: content, image: byMessage.get(id) }),
    );
    const pending = chat.fal_pending_input && JSON.parse(chat.fal_pending_input).input;
    if (pending && messages.length) messages.at(-1).pending = pending;
    return { id: chat.id, title: chat.title, images, messages };
  });
}

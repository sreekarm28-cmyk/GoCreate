import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const dataDirectory = new URL('../data/', import.meta.url);

export function openDatabase() {
  mkdirSync(dataDirectory, { recursive: true });
  let path = fileURLToPath(new URL('gocreate.sqlite', dataDirectory));
  const legacyPath = fileURLToPath(new URL('gochat.sqlite', dataDirectory));
  if (!existsSync(path) && existsSync(legacyPath)) {
    if (['-wal', '-shm', '-journal'].some(suffix => existsSync(legacyPath + suffix))) {
      path = legacyPath;
    } else {
      renameSync(legacyPath, path);
    }
  }
  const database = new DatabaseSync(path, {
    enableForeignKeyConstraints: true,
  });
  try {
    database.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;');
    database.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'));
    if (database.prepare('PRAGMA user_version').get().user_version === 0) {
      database.exec(readFileSync(new URL('migrations/001-add-image-generation-mode.sql', import.meta.url), 'utf8'));
    }
    database.exec('COMMIT;');
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function saveTurn(database, {
  profileId, conversationId, prompt, modelId, imageUrl, parentNumber = null, uploadedImageUrl = null,
  reply, imagePrompt = prompt,
}) {
  database.exec('BEGIN IMMEDIATE;');
  try {
    if (conversationId === null) {
      conversationId = database.prepare('INSERT INTO conversations (profile_id, title) VALUES (?, ?)')
        .run(profileId, prompt.trim()).lastInsertRowid;
    }

    const insertMessage = database.prepare(
      'INSERT INTO messages (conversation_id, role, content, image_number) VALUES (?, ?, ?, ?)',
    );
    if (!imageUrl) {
      insertMessage.run(conversationId, 'user', prompt, null);
      insertMessage.run(conversationId, 'assistant', reply, null);
      database.exec('COMMIT;');
      return { conversationId, reply };
    }
    let { number } = database.prepare(
      'SELECT COALESCE(MAX(image_number), 0) + 1 AS number FROM images WHERE conversation_id = ?',
    ).get(conversationId);
    const insertImage = database.prepare(`
      INSERT INTO images (conversation_id, image_number, parent_number, file_path, prompt, context, model_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt
    `);
    let uploadedImage;
    if (uploadedImageUrl) {
      const { createdAt } = insertImage.get(conversationId, number, null, uploadedImageUrl, '', JSON.stringify({ source: 'upload' }), 'uploaded');
      uploadedImage = { number, url: uploadedImageUrl, createdAt, mode: 'Uploaded image' };
      parentNumber = number;
      number += 1;
    }
    const context = JSON.stringify({ prompt, imagePrompt, sourceImageNumber: parentNumber });
    const { createdAt } = insertImage.get(conversationId, number, parentNumber, imageUrl, imagePrompt, context, modelId);
    insertMessage.run(conversationId, 'user', prompt, parentNumber);
    insertMessage.run(conversationId, 'assistant', parentNumber === null ? 'Image generated' : 'Image edited', number);
    database.exec('COMMIT;');
    return { conversationId, number, createdAt, uploadedImage };
  } catch (error) {
    database.exec('ROLLBACK;');
    throw error;
  }
}

export function getChatContext(database, conversationId) {
  const history = database.prepare(`
    SELECT role, substr(content, 1, 1000) AS text, image_number AS imageNumber
    FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12
  `).all(conversationId).reverse();
  const images = database.prepare(`
    SELECT image_number AS number, substr(prompt, 1, 300) AS prompt
    FROM images WHERE conversation_id = ? ORDER BY image_number DESC LIMIT 24
  `).all(conversationId);
  return { history, images };
}

export function loadConversations(database, profileId) {
  const chats = database.prepare('SELECT id, title FROM conversations WHERE profile_id = ? ORDER BY id DESC').all(profileId);
  const imagesForChat = database.prepare(`
    SELECT image_number AS number, file_path AS url, parent_number AS parent, model_id AS model,
           strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt
    FROM images WHERE conversation_id = ? ORDER BY image_number
  `);
  const messagesForChat = database.prepare(`
    SELECT role, content, image_number AS number
    FROM messages WHERE conversation_id = ? ORDER BY id
  `);
  return chats.map(chat => {
    const images = imagesForChat.all(chat.id).map(({ number, url, parent, model, createdAt }) => ({
      number,
      url,
      createdAt,
      mode: model === 'uploaded' ? 'Uploaded image' : parent === null ? 'New image' : `Edit of Image ${parent}`,
      feedback: model.split('/').at(-1),
    }));
    const byNumber = new Map(images.map(image => [image.number, image]));
    const messages = messagesForChat.all(chat.id).map(({ role, content, number }) =>
      role === 'assistant' ? { role, text: content, image: byNumber.get(number) } : { role, text: content },
    );
    return { ...chat, images, messages };
  });
}

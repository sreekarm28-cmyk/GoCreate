export { dataDirectory, openDatabase } from './database-connection.js';

function imageDate(value) {
  return (value instanceof Date ? value : new Date(value.replace(' ', 'T') + 'Z')).toISOString();
}

export async function deleteConversation(database, profileId, conversationId) {
  return database.transaction(async db => {
    const chat = await db.get('SELECT id FROM chats WHERE id = ? AND user_id = ?' + db.lock, conversationId, profileId);
    if (!chat) return null;
    const images = await db.all('SELECT file_path FROM images WHERE chat_id = ?', conversationId);
    await db.run('DELETE FROM chats WHERE id = ? AND user_id = ?', conversationId, profileId);
    return images.map(image => image.file_path);
  });
}

export async function saveTurn(database, {
  profileId, conversationId, prompt, modelId, imageUrl, parentNumber = null, uploadedImageUrl = null,
  reply, falConversationId, falArtifactId = null, pending = null,
}) {
  return database.transaction(async db => {
    if (conversationId === null) {
      const created = await db.get('INSERT INTO chats (user_id, title) VALUES (?, ?) RETURNING id', profileId, prompt.trim());
      conversationId = created.id;
    }
    const chat = await db.get('SELECT id FROM chats WHERE id = ? AND user_id = ?' + db.lock, conversationId, profileId);
    if (!chat) throw new Error('Chat not found.');

    const insertMessage = 'INSERT INTO messages (chat_id, role, content) VALUES (?, ?, ?) RETURNING id';
    const insertImage = `
      INSERT INTO images (chat_id, number, result_message_id, parent_image_id, file_path, model_id, fal_artifact_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING id, created_at
    `;
    let { number } = await db.get(
      'SELECT COALESCE(MAX(number), 0) + 1 AS number FROM images WHERE chat_id = ?', chat.id,
    );
    let parentId = null;
    if (parentNumber !== null) {
      const parent = await db.get('SELECT id FROM images WHERE chat_id = ? AND number = ?', chat.id, parentNumber);
      if (!parent) throw new Error('The selected image was not found in this chat.');
      parentId = parent.id;
    }
    let uploadedImage;
    if (uploadedImageUrl) {
      const { id, created_at } = await db.get(insertImage, chat.id, number, null, null, uploadedImageUrl, 'uploaded', null);
      uploadedImage = { number, url: uploadedImageUrl, createdAt: imageDate(created_at), mode: 'Uploaded image' };
      parentId = id;
      parentNumber = number++;
    }
    await db.run('UPDATE chats SET fal_conversation_id = ?, fal_pending_input = ? WHERE id = ?',
      falConversationId, pending ? JSON.stringify({ ...pending, parentNumber }) : null, chat.id);

    await db.get(insertMessage, chat.id, 'user', prompt);
    const { id: messageId } = await db.get(insertMessage, chat.id, 'assistant', reply);
    if (!imageUrl) return { conversationId, reply, uploadedImage };

    const { id: previousMessageId } = await db.get(
      'SELECT COALESCE(MAX(result_message_id), 0) AS id FROM images WHERE chat_id = ?', chat.id,
    );
    const { id, created_at } = await db.get(insertImage, chat.id, number, messageId, parentId, imageUrl, modelId, falArtifactId);
    await db.run(`UPDATE messages SET context_image_id = ?
      WHERE chat_id = ? AND id > ? AND id <= ? AND context_image_id IS NULL
    `, id, chat.id, previousMessageId, messageId);
    return { conversationId, number, createdAt: imageDate(created_at), uploadedImage, parentNumber, reply };
  });
}

export async function loadConversations(database, profileId) {
  const chats = await database.all('SELECT id, title, fal_pending_input FROM chats WHERE user_id = ? ORDER BY id DESC', profileId);
  const imagesForChat = `
    SELECT image.number, image.file_path AS url, parent.number AS parent, image.model_id AS model,
           image.result_message_id, image.created_at
    FROM images AS image LEFT JOIN images AS parent ON parent.id = image.parent_image_id
    WHERE image.chat_id = ? ORDER BY image.number
  `;
  const messagesForChat = 'SELECT id, role, content FROM messages WHERE chat_id = ? ORDER BY id';
  return Promise.all(chats.map(async chat => {
    const byMessage = new Map();
    const images = (await database.all(imagesForChat, chat.id)).map(({ number, url, parent, model, result_message_id, created_at }) => {
      const image = {
        number, url, createdAt: imageDate(created_at),
        mode: model === 'uploaded' ? 'Uploaded image' : parent === null ? 'New image' : `Edit of Image ${parent}`,
        feedback: model,
      };
      if (result_message_id !== null) byMessage.set(result_message_id, image);
      return image;
    });
    const messages = (await database.all(messagesForChat, chat.id)).map(({ id, role, content }) =>
      ({ role, text: content, image: byMessage.get(id) }),
    );
    const pending = chat.fal_pending_input && JSON.parse(chat.fal_pending_input).input;
    if (pending && messages.length) messages.at(-1).pending = pending;
    return { id: chat.id, title: chat.title, images, messages };
  }));
}

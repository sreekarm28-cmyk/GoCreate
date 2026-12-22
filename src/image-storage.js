import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { dataDirectory } from './database.js';

const imageDirectory = new URL('images/', dataDirectory);
export const imageTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function localStorage() {
  return {
    async save(filename, bytes) {
      await mkdir(imageDirectory, { recursive: true });
      await writeFile(new URL(filename, imageDirectory), bytes, { flag: 'wx' });
    },
    read: filename => readFile(new URL(filename, imageDirectory)),
    async remove(filename) {
      try {
        await unlink(new URL(filename, imageDirectory));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    },
  };
}

export async function openImageStorage() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'gocreate-images';
  if (!process.env.DATABASE_URL?.trim() && !url && !key && process.env.RENDER !== 'true') return localStorage();
  if (!url || !key || !process.env.DATABASE_URL?.trim()) {
    throw new Error('Set DATABASE_URL, SUPABASE_URL and SUPABASE_SECRET_KEY together.');
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const storage = client.storage;
  const { data: buckets, error: listError } = await storage.listBuckets();
  if (listError) throw new Error('Supabase Storage initialization failed. Check SUPABASE_URL and SUPABASE_SECRET_KEY.');
  let existing = buckets.find(item => item.id === bucket);
  if (!existing) {
    const { error } = await storage.createBucket(bucket, { public: false });
    if (error) {
      // Another deployment may have created the bucket at the same time.
      const result = await storage.getBucket(bucket);
      if (result.error || !result.data) throw new Error('Could not create the Supabase image bucket.');
      existing = result.data;
    }
  }
  if (existing?.public) throw new Error('Set the Supabase image storage bucket to private.');
  console.log('Supabase private image storage is ready.');
  const files = storage.from(bucket);
  return {
    async save(filename, bytes) {
      const contentType = imageTypes[filename.split('.').at(-1)];
      const { error } = await files.upload(filename, bytes, { contentType, upsert: false });
      if (error) throw new Error('Could not save the image to Supabase Storage.');
    },
    async read(filename) {
      const { data, error } = await files.download(filename);
      if (error) throw new Error('Could not read the image from Supabase Storage.');
      return Buffer.from(await data.arrayBuffer());
    },
    async remove(filename) {
      const { error } = await files.remove([filename]);
      if (error) throw new Error('Could not delete the image from Supabase Storage.');
    },
  };
}

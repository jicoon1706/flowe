import { decode } from 'base64-arraybuffer';
import { supabase } from '../lib/supabase';
import { fromSupabaseError, type Result, type SupabaseError } from '../utils/result';

export const storageService = {
  // Avatars
  async uploadAvatar(userId: string, base64Image: string): Promise<Result<string, SupabaseError>> {
    const path = `${userId}/avatar.jpg`;
    const { error } = await supabase.storage
      .from('avatars')
      .upload(path, decode(base64Image), { contentType: 'image/jpeg', upsert: true });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    return { ok: true, data: data.publicUrl };
  },

  async deleteAvatar(userId: string): Promise<Result<void, SupabaseError>> {
    const { error } = await supabase.storage.from('avatars').remove([`${userId}/avatar.jpg`]);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },

  // Receipts (private bucket — use signed URL)
  async uploadReceipt(userId: string, transactionId: string, base64Image: string): Promise<Result<string, SupabaseError>> {
    const path = `${userId}/${transactionId}.jpg`;
    const { error } = await supabase.storage
      .from('receipts')
      // One receipt per transaction at a fixed path: re-attaching one while
      // editing replaces it instead of failing with "already exists".
      .upload(path, decode(base64Image), { contentType: 'image/jpeg', upsert: true });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    const { data, error: urlError } = await supabase.storage.from('receipts').createSignedUrl(path, 60 * 60);
    if (urlError) return { ok: false, error: fromSupabaseError(urlError) };
    return { ok: true, data: data.signedUrl };
  },

  async getReceiptUrl(path: string): Promise<Result<string, SupabaseError>> {
    const { data, error } = await supabase.storage.from('receipts').createSignedUrl(path, 60 * 60);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: data.signedUrl };
  },

  async deleteReceipt(path: string): Promise<Result<void, SupabaseError>> {
    const { error } = await supabase.storage.from('receipts').remove([path]);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },

  // Tabung covers (private bucket — use signed URL). Migration 20261124.
  // A new file per upload, so Undo can put the previous cover back.
  async uploadTabungCover(userId: string, accountId: string, base64Image: string): Promise<Result<string, SupabaseError>> {
    const path = `${userId}/${accountId}-${Date.now()}.jpg`;
    const { error } = await supabase.storage
      .from('tabung-covers')
      .upload(path, decode(base64Image), { contentType: 'image/jpeg' });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: path };
  },

  async getTabungCoverUrls(paths: string[]): Promise<Result<Record<string, string>, SupabaseError>> {
    if (paths.length === 0) return { ok: true, data: {} };
    const { data, error } = await supabase.storage.from('tabung-covers').createSignedUrls(paths, 60 * 60);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    const map: Record<string, string> = {};
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) map[item.path] = item.signedUrl;
    }
    return { ok: true, data: map };
  },

  async deleteTabungCover(path: string): Promise<Result<void, SupabaseError>> {
    const { error } = await supabase.storage.from('tabung-covers').remove([path]);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },

  // Learn Images (private bucket — use signed URL)
  async uploadLearnImage(userId: string, entryId: string, imageId: string, base64Image: string): Promise<Result<string, SupabaseError>> {
    const path = `${userId}/${entryId}/${imageId}.jpg`;
    const { error } = await supabase.storage
      .from('learn-images')
      .upload(path, decode(base64Image), { contentType: 'image/jpeg' });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    const { data, error: urlError } = await supabase.storage.from('learn-images').createSignedUrl(path, 60 * 60);
    if (urlError) return { ok: false, error: fromSupabaseError(urlError) };
    return { ok: true, data: data.signedUrl };
  },

  async getLearnImageUrl(path: string): Promise<Result<string, SupabaseError>> {
    const { data, error } = await supabase.storage.from('learn-images').createSignedUrl(path, 60 * 60);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: data.signedUrl };
  },

  // Batch sign many learn images in a single request (much faster than N calls).
  async getLearnImageUrls(paths: string[]): Promise<Result<Record<string, string>, SupabaseError>> {
    if (paths.length === 0) return { ok: true, data: {} };
    const { data, error } = await supabase.storage.from('learn-images').createSignedUrls(paths, 60 * 60);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    const map: Record<string, string> = {};
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) map[item.path] = item.signedUrl;
    }
    return { ok: true, data: map };
  },

  // PDFs live in the same bucket and the same learn_entry_images rows as photos —
  // an entry's attachments are one ordered list, and the extension in the path is
  // all we need to tell them apart (see isPdfPath).
  async uploadLearnPdf(userId: string, entryId: string, fileId: string, base64Pdf: string): Promise<Result<string, SupabaseError>> {
    const path = `${userId}/${entryId}/${fileId}.pdf`;
    const { error } = await supabase.storage
      .from('learn-images')
      .upload(path, decode(base64Pdf), { contentType: 'application/pdf' });
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: path };
  },

  async deleteLearnImage(path: string): Promise<Result<void, SupabaseError>> {
    const { error } = await supabase.storage.from('learn-images').remove([path]);
    if (error) return { ok: false, error: fromSupabaseError(error) };
    return { ok: true, data: undefined };
  },
};
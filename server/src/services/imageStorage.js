const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const logger = require('../utils/logger');
const { getPublicUploadUrl, verifyPublicDelivery } = require('./publicImageDelivery');

const { parseImageData, ImageValidationError } = require('./imageData');

// Only log fixed diagnostic categories and numeric HTTP status. Provider error
// text can include credentials, signatures or user-controlled input.
function uploadFailure(response, payload) {
  const status = Number.isInteger(response.status) ? response.status : 0;
  const detail = typeof payload?.error?.message === 'string' ? payload.error.message : '';
  if (status === 401 || /invalid (?:api key|signature)|unknown api key|authentication failed/i.test(detail)) {
    return { code: 'IMAGE_STORAGE_AUTH_FAILED', message: 'Image storage authentication failed. Contact support.' };
  }
  if (status === 429 || /quota|credit limit|usage limit|rate limit/i.test(detail)) {
    return { code: 'IMAGE_STORAGE_LIMIT', message: 'Image storage has reached a usage limit. Please try again later.' };
  }
  if (status === 403 || /not allowed|not permitted|disabled|restricted/i.test(detail)) {
    return { code: 'IMAGE_STORAGE_RESTRICTED', message: 'Image storage has restricted this upload. Contact support.' };
  }
  if (status === 400 && /invalid image|invalid file|unsupported image|corrupt image|invalid image file/i.test(detail)) {
    return { code: 'IMAGE_FILE_REJECTED', message: 'The image could not be decoded. Choose another JPEG, PNG, WebP or GIF.' };
  }
  if (status === 400) return { code: 'IMAGE_STORAGE_REQUEST_REJECTED', message: 'Image storage rejected the upload request. Please try another image or contact support.' };
  return { code: 'IMAGE_STORAGE_UPLOAD_FAILED', message: 'Image storage provider rejected the upload' };
}

function storageError(statusCode, message, code) {
  return Object.assign(new Error(message), { statusCode, code, isOperational: true });
}

async function destroyCloudinaryImage(cloud, publicId) {
  if (env.NODE_ENV !== 'production' || cloud !== env.CLOUDINARY_CLOUD_NAME ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(cloud) ||
      typeof publicId !== 'string' || !/^blog-platform\/[a-f0-9]{36}$/.test(publicId)) return false;
  try {
    const credentials = Buffer.from(env.CLOUDINARY_API_KEY + ':' + env.CLOUDINARY_API_SECRET).toString('base64');
    const response = await fetch('https://api.cloudinary.com/v1_1/' + cloud + '/image/destroy', {
      method: 'POST', headers: { Authorization: 'Basic ' + credentials },
      body: new URLSearchParams({ public_id: publicId, invalidate: 'true', type: 'upload' }),
      redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    const result = await response.json().catch(() => null);
    return response.ok && ['ok', 'not found'].includes(result?.result);
  } catch { return false; }
}

const storeImage = async (dataUrl, { managedCover = false } = {}) => {
  try {
    const { buffer, mimeType } = parseImageData(dataUrl);
    // Generate the storage filename only from random bytes and literal suffixes.
    const id = crypto.randomBytes(18).toString('hex');
    let extension;
    switch (mimeType) {
      case 'image/jpeg': extension = '.jpg'; break;
      case 'image/png': extension = '.png'; break;
      case 'image/webp': extension = '.webp'; break;
      case 'image/gif': extension = '.gif'; break;
      default: throw storageError(415, 'Unsupported image format', 'IMAGE_VALIDATION_FAILED');
    }
    const filename = id + extension;

    if (env.NODE_ENV === 'production') {
      if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
        throw storageError(503, 'Image storage is not configured', 'IMAGE_STORAGE_UNAVAILABLE');
      }

      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType }), filename);
      // Explicit public ID path works with both fixed and dynamic folder modes.
      // Default image/upload delivery is public; do not attach token access
      // control rules to public blog and profile images.
      const publicId = 'blog-platform/' + id;
      form.append('public_id', publicId);
      form.append('overwrite', 'false');

      const credentials = Buffer.from(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`).toString('base64');
      const uploadUrl = `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`;
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: { Authorization: `Basic ${credentials}` },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok || typeof payload?.secure_url !== 'string') {
        const failure = uploadFailure(response, payload);
        logger.warn('Cloudinary upload rejected', {
          providerStatus: Number.isInteger(response.status) ? response.status : 0,
          code: failure.code,
        });
        throw storageError(failure.code === 'IMAGE_FILE_REJECTED' ? 422 : 502, failure.message, failure.code);
      }

      const url = getPublicUploadUrl(payload, env.CLOUDINARY_CLOUD_NAME, id);
      if (!url) {
        if (managedCover) await destroyCloudinaryImage(env.CLOUDINARY_CLOUD_NAME, publicId);
        throw storageError(502, 'Image storage returned an invalid or restricted asset URL', 'IMAGE_STORAGE_INVALID_URL');
      }
      // Upload success alone does not prove anonymous CDN delivery. Do not save
      // a link that requires credentials, is restricted, or returns an error page.
      if (!await verifyPublicDelivery(url)) {
        if (managedCover) await destroyCloudinaryImage(env.CLOUDINARY_CLOUD_NAME, publicId);
        throw storageError(502, 'Image uploaded but public delivery is unavailable. Check Cloudinary public access settings and retry.', 'IMAGE_STORAGE_PUBLIC_DELIVERY_FAILED');
      }

      return { url, mimeType, size: buffer.length, publicId, cloud: env.CLOUDINARY_CLOUD_NAME };
    }

    // Local filesystem storage is retained for development and automated tests only.
    const uploadDirectory = path.resolve(env.UPLOAD_DIR);
    // Enforce containment at the filesystem sink as defense in depth.
    if (!/^[a-f0-9]{36}\.(?:jpg|png|webp|gif)$/.test(filename)) {
      throw storageError(415, 'Invalid storage filename', 'IMAGE_VALIDATION_FAILED');
    }
    const target = path.resolve(uploadDirectory, filename);
    if (!target.startsWith(uploadDirectory + path.sep)) {
      throw storageError(415, 'Invalid storage path', 'IMAGE_VALIDATION_FAILED');
    }
    await fs.mkdir(uploadDirectory, { recursive: true, mode: 0o750 });
    await fs.writeFile(target, buffer, { flag: 'wx', mode: 0o640 });
    return { url: `/uploads/${filename}`, mimeType, size: buffer.length };
  } catch (error) {
    if (error instanceof ImageValidationError) {
      throw storageError(error.statusCode, error.message, 'IMAGE_VALIDATION_FAILED');
    }
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw storageError(504, 'Image storage timed out. Please retry.', 'IMAGE_STORAGE_TIMEOUT');
    }
    throw error;
  }
};

module.exports = { storeImage, destroyCloudinaryImage };

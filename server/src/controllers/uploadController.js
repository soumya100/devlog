const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const logger = require('../utils/logger');
const { getPublicUploadUrl, verifyPublicDelivery } = require('../services/publicImageDelivery');

const { parseImageData, ImageValidationError } = require('../services/imageData');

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

const uploadImage = async (req, res, next) => {
  try {
    const { buffer, mimeType, extension } = parseImageData(req.body?.dataUrl);
    const filename = `${crypto.randomBytes(18).toString('hex')}${extension}`;

    if (env.NODE_ENV === 'production') {
      if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
        return res.status(503).json({ success: false, message: 'Image storage is not configured' });
      }

      const form = new FormData();
      form.append('file', new Blob([buffer], { type: mimeType }), filename);
      // Explicit public ID path works with both fixed and dynamic folder modes.
      // Default image/upload delivery is public; do not attach token access
      // control rules to public blog and profile images.
      form.append('public_id', 'blog-platform/' + filename.slice(0, -extension.length));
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
        return res.status(failure.code === 'IMAGE_FILE_REJECTED' ? 422 : 502).json({ success: false, ...failure });
      }

      const url = getPublicUploadUrl(payload, env.CLOUDINARY_CLOUD_NAME, filename.slice(0, -extension.length));
      if (!url) {
        return res.status(502).json({ success: false, message: 'Image storage returned an invalid or restricted asset URL' });
      }
      // Upload success alone does not prove anonymous CDN delivery. Do not save
      // a link that requires credentials, is restricted, or returns an error page.
      if (!await verifyPublicDelivery(url)) {
        return res.status(502).json({ success: false, message: 'Image uploaded but public delivery is unavailable. Check Cloudinary public access settings and retry.' });
      }

      return res.status(201).json({
        success: true,
        message: 'Image uploaded',
        data: { url, mimeType, size: buffer.length },
      });
    }

    // Local filesystem storage is retained for development and automated tests only.
    const uploadDirectory = path.resolve(env.UPLOAD_DIR);
    await fs.mkdir(uploadDirectory, { recursive: true, mode: 0o750 });
    await fs.writeFile(path.join(uploadDirectory, filename), buffer, { flag: 'wx', mode: 0o640 });
    return res.status(201).json({
      success: true,
      message: 'Image uploaded',
      data: { url: `/uploads/${filename}`, mimeType, size: buffer.length },
    });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return res.status(504).json({ success: false, message: 'Image storage timed out. Please retry.' });
    }
    return next(error);
  }
};

module.exports = { uploadImage };

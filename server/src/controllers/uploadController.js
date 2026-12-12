const { storeImage } = require('../services/imageStorage');

const uploadImage = async (req, res, next) => {
  try {
    const { url, mimeType, size } = await storeImage(req.body?.dataUrl);
    return res.status(201).json({ success: true, message: 'Image uploaded', data: { url, mimeType, size } });
  } catch (error) {
    if (error.isOperational) {
      return res.status(error.statusCode).json({ success: false, message: error.message, code: error.code });
    }
    return next(error);
  }
};

module.exports = { uploadImage };

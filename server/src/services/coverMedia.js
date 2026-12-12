const CoverAsset = require('../models/CoverAsset');
const Post = require('../models/Post');
const Draft = require('../models/Draft');
const PostVersion = require('../models/PostVersion');
const User = require('../models/User');
const { storeImage, destroyCloudinaryImage } = require('./imageStorage');
const logger = require('../utils/logger');

const HOUR = 60 * 60 * 1000;
const later = () => new Date(Date.now() + HOUR);

async function createCover(dataUrl, owner, purpose = 'article') {
  const media = await storeImage(dataUrl, { managedCover: true, purpose });
  if (!media.publicId) return media.url; // local development/test only
  try {
    await CoverAsset.create({
      owner, url: media.url, cloud: media.cloud, publicId: media.publicId, cleanupAfter: later(),
    });
  } catch (error) {
    // No document has received this new random URL yet.
    await destroyCloudinaryImage(media.cloud, media.publicId);
    throw error;
  }
  return media.url;
}

async function isManagedCover(url, owner) {
  if (!url) return false;
  return Boolean(await CoverAsset.exists({ url, owner }));
}

async function stillReferenced(url) {
  // Keep images shared with other articles, historical versions or profiles.
  const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const content = { $regex: escaped };
  const refs = await Promise.all([
    Post.exists({ $or: [{ coverImage: url }, { content }] }),
    Draft.exists({ $or: [{ coverImage: url }, { content }] }),
    PostVersion.exists({ $or: [{ coverImage: url }, { content }] }),
    User.exists({ $or: [{ avatar: url }, { coverPhoto: url }] }),
  ]);
  return refs.some(Boolean);
}

async function cleanupAsset(asset) {
  // Lease the deletion attempt; concurrent workers cannot claim the same record.
  const claimed = await CoverAsset.findOneAndUpdate(
    { _id: asset._id, cleanupAfter: { $ne: null, $lte: new Date() } },
    { $set: { cleanupAfter: later() } }, { new: true },
  );
  if (!claimed) return;
  if (await stillReferenced(claimed.url)) {
    await CoverAsset.updateOne({ _id: claimed._id }, { $set: { cleanupAfter: null } });
    return;
  }
  if (await destroyCloudinaryImage(claimed.cloud, claimed.publicId)) {
    await CoverAsset.deleteOne({ _id: claimed._id });
  } else {
    // Keep the record for a later retry; never expose provider credentials.
    logger.warn('Managed cover cleanup will retry');
  }
}

async function releaseCover(url, owner) {
  if (!url) return;
  try {
    // Only assets uploaded as covers by this application and owned by the
    // resource author are eligible. Never destroy an arbitrary pasted URL.
    const asset = await CoverAsset.findOneAndUpdate({ url, owner },
      { $set: { cleanupAfter: new Date() } }, { new: true });
    if (asset) await cleanupAsset(asset);
  } catch {
    logger.warn('Managed cover cleanup could not complete');
  }
}

async function cleanupDueCovers() {
  try {
    const due = await CoverAsset.find({ cleanupAfter: { $ne: null, $lte: new Date() } }).limit(10);
    for (const asset of due) await cleanupAsset(asset);
  } catch {
    logger.warn('Managed cover cleanup worker could not complete');
  }
}

module.exports = { createCover, isManagedCover, releaseCover, cleanupDueCovers };

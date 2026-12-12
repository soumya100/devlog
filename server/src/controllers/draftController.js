const mongoose = require('mongoose');
const Draft = require('../models/Draft');
const User = require('../models/User');
const postService = require('../services/postService');
const { successResponse } = require('../utils/apiResponse');
const { USER_STATUS } = require('../constants/roles');
const { createCover, releaseCover } = require('../services/coverMedia');

const invalidId = () => {
  const error = new Error('Invalid draft identifier');
  error.statusCode = 400;
  error.code = 'INVALID_ID';
  return error;
};

const listDrafts = async (req, res, next) => {
  try {
    const drafts = await Draft.find({ $or: [{ author: req.user._id }, { collaborators: req.user._id }] }).select('-content').sort({ updatedAt: -1 }).lean();
    return successResponse(res, 200, 'Drafts retrieved successfully', drafts);
  } catch (err) { next(err); }
};

const getDraft = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw invalidId();
    const draft = await Draft.findOne({ _id: req.params.id, $or: [{ author: req.user._id }, { collaborators: req.user._id }] }).populate('author', 'username avatar').populate('collaborators', 'username avatar').lean();
    if (!draft) {
      const error = new Error('Draft not found');
      error.statusCode = 404;
      error.code = 'DRAFT_NOT_FOUND';
      throw error;
    }
    return successResponse(res, 200, 'Draft retrieved successfully', draft);
  } catch (err) { next(err); }
};

const saveDraft = async (req, res, next) => {
  try {
    const payload = req.body || {};
    if (typeof payload.content === 'string' && payload.content.length > 200000) { const error = new Error('Draft content cannot exceed 200,000 characters'); error.statusCode = 400; error.code = 'CONTENT_TOO_LARGE'; throw error; }
    if (typeof payload.title === 'string' && payload.title.length > 200) { const error = new Error('Title cannot exceed 200 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    if (typeof payload.excerpt === 'string' && payload.excerpt.length > 300) { const error = new Error('Excerpt cannot exceed 300 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    if (typeof payload.coverImage === 'string' && payload.coverImage.length > 500) { const error = new Error('Cover image reference cannot exceed 500 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    if (Array.isArray(payload.tags) && (payload.tags.length > 10 || payload.tags.some((tag) => typeof tag !== 'string' || tag.length > 30))) { const error = new Error('Drafts support up to 10 tags, each no longer than 30 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    const coverImage = payload.coverDataUrl !== undefined ? await createCover(payload.coverDataUrl, req.user._id) : (typeof payload.coverImage === 'string' ? payload.coverImage.trim() : '');
    const draft = await Draft.create({
      title: typeof payload.title === 'string' ? payload.title.trim() : '',
      content: typeof payload.content === 'string' ? payload.content : '',
      excerpt: typeof payload.excerpt === 'string' ? payload.excerpt.trim() : '',
      coverImage,
      tags: Array.isArray(payload.tags) ? payload.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim().toLowerCase()).filter(Boolean) : [],
      author: req.user._id,
    });
    return successResponse(res, 201, 'Draft saved successfully', draft);
  } catch (err) { next(err); }
};

const updateDraft = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw invalidId();
    const allowed = ['title', 'content', 'excerpt', 'coverImage', 'tags'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      if (key === 'tags') {
        if (!Array.isArray(req.body.tags) || !req.body.tags.every((tag) => typeof tag === 'string')) {
          const error = new Error('Tags must be an array of strings');
          error.statusCode = 400;
          error.code = 'VALIDATION_ERROR';
          throw error;
        }
        if (req.body.tags.length > 10 || req.body.tags.some((tag) => tag.length > 30)) {
          const error = new Error('Drafts support up to 10 tags, each no longer than 30 characters');
          error.statusCode = 400;
          error.code = 'VALIDATION_ERROR';
          throw error;
        }
        updates.tags = req.body.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
      } else if (typeof req.body[key] !== 'string') {
        const error = new Error(key + ' must be a string');
        error.statusCode = 400;
        error.code = 'VALIDATION_ERROR';
        throw error;
      } else {
        updates[key] = key === 'title' || key === 'excerpt' || key === 'coverImage' ? req.body[key].trim() : req.body[key];
      }
    }
    if (typeof updates.content === 'string' && updates.content.length > 200000) { const error = new Error('Draft content cannot exceed 200,000 characters'); error.statusCode = 400; error.code = 'CONTENT_TOO_LARGE'; throw error; }
    if (typeof updates.title === 'string' && updates.title.length > 200) { const error = new Error('Title cannot exceed 200 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    if (typeof updates.excerpt === 'string' && updates.excerpt.length > 300) { const error = new Error('Excerpt cannot exceed 300 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    if (typeof updates.coverImage === 'string' && updates.coverImage.length > 500) { const error = new Error('Cover image reference cannot exceed 500 characters'); error.statusCode = 400; error.code = 'VALIDATION_ERROR'; throw error; }
    const draftId = new mongoose.Types.ObjectId(req.params.id);
    const actorId = new mongoose.Types.ObjectId(String(req.user._id));
    const filter = { _id: draftId, $or: [{ author: actorId }, { collaborators: actorId }] };
    // Request revision is compared as a scalar, never passed to a query.
    // The actual write is guarded by the stored revision to prevent races.
    const before = await Draft.findOne(filter).select('author coverImage revision');
    const revisionMatches = before && (!Number.isSafeInteger(req.body.revision) || before.revision === req.body.revision);
    if (revisionMatches && req.body.coverDataUrl !== undefined) updates.coverImage = await createCover(req.body.coverDataUrl, before.author);
    const draft = revisionMatches && await Draft.findOneAndUpdate(
      { ...filter, revision: Number(before.revision) },
      { $set: updates, $inc: { revision: 1 } },
      { new: true, runValidators: true }
    );
    if (!draft) {
      const exists = await Draft.exists({ _id: req.params.id, $or: [{ author: req.user._id }, { collaborators: req.user._id }] });
      const error = new Error(exists && Number.isInteger(req.body.revision) ? 'This draft changed elsewhere. Reload the latest version before saving.' : 'Draft not found');
      error.statusCode = exists && Number.isInteger(req.body.revision) ? 409 : 404;
      error.code = exists && Number.isInteger(req.body.revision) ? 'DRAFT_REVISION_CONFLICT' : 'DRAFT_NOT_FOUND';
      throw error;
    }
    if (before.coverImage !== draft.coverImage) await releaseCover(before.coverImage, before.author);
    return successResponse(res, 200, 'Draft saved successfully', draft);
  } catch (err) { next(err); }
};

const publishDraft = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw invalidId();
    const draft = await Draft.findOne({ _id: req.params.id, author: req.user._id });
    if (!draft) {
      const error = new Error('Draft not found');
      error.statusCode = 404;
      error.code = 'DRAFT_NOT_FOUND';
      throw error;
    }
    if (!draft.title || draft.title.trim().length < 3 || !draft.content || draft.content.trim().length < 10) {
      const error = new Error('A title of at least 3 characters and article content of at least 10 characters are required to publish');
      error.statusCode = 400;
      error.code = 'DRAFT_INCOMPLETE';
      throw error;
    }
    // Claim the draft atomically so parallel publish requests cannot create
    // multiple articles from the same draft. Expired claims are recoverable.
    const claimBefore = new Date(Date.now() - 5 * 60 * 1000);
    const publishingAt = new Date();
    const claimedDraft = await Draft.findOneAndUpdate(
      {
        _id: draft._id,
        author: req.user._id,
        $or: [{ publishingAt: null }, { publishingAt: { $exists: false } }, { publishingAt: { $lt: claimBefore } }],
      },
      { $set: { publishingAt } },
      { new: true }
    );
    if (!claimedDraft) {
      const error = new Error('This draft is already being published. Please wait and refresh your drafts.');
      error.statusCode = 409;
      error.code = 'DRAFT_PUBLISH_IN_PROGRESS';
      throw error;
    }
    try {
      const post = await postService.createPost({
        title: claimedDraft.title.trim(),
        content: claimedDraft.content.trim(),
        excerpt: claimedDraft.excerpt,
        tags: claimedDraft.tags,
        coverImage: claimedDraft.coverImage,
        authorId: req.user._id,
        req,
      });
      await Draft.deleteOne({ _id: claimedDraft._id, author: req.user._id, publishingAt });
      return successResponse(res, 201, 'Draft published successfully', post);
    } catch (publishError) {
      await Draft.updateOne(
        { _id: claimedDraft._id, author: req.user._id, publishingAt },
        { $set: { publishingAt: null } }
      );
      throw publishError;
    }
  } catch (err) { next(err); }
};

const deleteDraft = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw invalidId();
    const removed = await Draft.findOneAndDelete({ _id: req.params.id, author: req.user._id });
    if (!removed) {
      const error = new Error('Draft not found');
      error.statusCode = 404;
      error.code = 'DRAFT_NOT_FOUND';
      throw error;
    }
    await releaseCover(removed.coverImage, removed.author);
    return successResponse(res, 200, 'Draft deleted successfully');
  } catch (err) { next(err); }
};


const addCollaborator = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) throw invalidId();
    const username = String(req.body?.username || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) {
      const error = new Error('Enter a valid username');
      error.statusCode = 400;
      throw error;
    }
    const draft = await Draft.findOne({ _id: req.params.id, author: req.user._id });
    if (!draft) {
      const error = new Error('Only the draft owner can manage collaborators');
      error.statusCode = 404;
      throw error;
    }
    const collaborator = await User.findOne({ username, status: USER_STATUS.ACTIVE }).select('_id username');
    if (!collaborator) {
      const error = new Error('Active user not found');
      error.statusCode = 404;
      throw error;
    }
    if (collaborator._id.equals(req.user._id)) {
      const error = new Error('The owner is already a collaborator');
      error.statusCode = 400;
      throw error;
    }
    if (!draft.collaborators.some((id) => id.equals(collaborator._id))) {
      draft.collaborators.push(collaborator._id);
      await draft.save();
    }
    return successResponse(res, 200, 'Collaborator added', { username: collaborator.username, revision: draft.revision });
  } catch (error) { next(error); }
};

const removeCollaborator = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.userId)) throw invalidId();
    const draft = await Draft.findOneAndUpdate(
      { _id: req.params.id, author: req.user._id },
      { $pull: { collaborators: req.params.userId }, $inc: { revision: 1 } },
      { new: true }
    );
    if (!draft) {
      const error = new Error('Draft not found or you are not its owner');
      error.statusCode = 404;
      throw error;
    }
    const io = req.app.get('io');
    if (io) {
      const room = `draft_${req.params.id}`;
      const sockets = await io.in(room).fetchSockets();
      const removedUserId = String(req.params.userId).toLowerCase();
      await Promise.all(sockets.filter((item) => String(item.data.userId || '').toLowerCase() === removedUserId).map((item) => item.leave(room)));
    }
    return successResponse(res, 200, 'Collaborator removed');
  } catch (error) { next(error); }
};

module.exports = { listDrafts, getDraft, saveDraft, updateDraft, publishDraft, deleteDraft, addCollaborator, removeCollaborator };

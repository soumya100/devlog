const Post = require('../models/Post');
const PostVersion = require('../models/PostVersion');
const Comment = require('../models/Comment');
const { createUniqueSlug } = require('../utils/slugify');
const { ACTIVITY_TYPES } = require('../constants/activityTypes');
const { recordActivity } = require('../middleware/activityLogger');
const { ROLES } = require('../constants/roles');
const { sanitizePublicUser } = require('../utils/publicUser');
const { htmlToText } = require('../utils/htmlToText');
const { createCover, isManagedCover, releaseCover } = require('./coverMedia');

/**
 * Create a new blog post
 */
const createPost = async ({ title, content, excerpt, tags = [], coverImage = '', coverDataUrl, seoTitle = '', seoDescription = '', canonicalUrl = '', noIndex = false, scheduledAt = null, authorId, req }) => {
  const slug = await createUniqueSlug(Post, title);

  const scheduleDate = scheduledAt ? new Date(scheduledAt) : null;
  if (scheduleDate && (!Number.isFinite(scheduleDate.getTime()) || scheduleDate <= new Date())) {
    const error = new Error('Scheduled publishing time must be in the future');
    error.statusCode = 400;
    error.code = 'INVALID_SCHEDULE_TIME';
    throw error;
  }

  // Validate the schedule before sending any bytes to storage.
  if (coverDataUrl !== undefined) coverImage = await createCover(coverDataUrl, authorId);
  const post = await Post.create({
    title,
    slug,
    content,
    excerpt: excerpt || htmlToText(content).slice(0, 160) + '...',
    tags: tags.map((t) => t.toLowerCase().trim()),
    coverImage,
    seoTitle,
    seoDescription,
    canonicalUrl,
    noIndex,
    status: scheduleDate ? 'scheduled' : 'published',
    scheduledAt: scheduleDate,
    publishedAt: scheduleDate ? null : new Date(),
    author: authorId,
  });

  await post.populate({ path: 'author', select: 'username avatar', transform: sanitizePublicUser });

  if (req) {
    recordActivity({
      action: ACTIVITY_TYPES.POST_CREATE,
      resourceType: 'POST',
      resourceId: post._id.toString(),
      details: { title: post.title, slug: post.slug },
      req,
    });

    // Real-time notification if socket instance exists
    const io = req.app.get('io');
    if (io && post.status === 'published') {
      io.emit('new_post', {
        id: post._id,
        title: post.title,
        slug: post.slug,
        author: post.author.username,
        createdAt: post.createdAt,
      });
    }
  }

  return post;
};

/**
 * Get paginated posts with optional filtering and search
 */
const getPosts = async ({ page = 1, limit = 10, search, tag, author, includeDeleted = false }) => {
  const filter = {};
  for (const value of [search, tag, author]) {
    if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > 200)) {
      throw Object.assign(new Error('Invalid post filter'), { statusCode: 400 });
    }
  }

  if (!includeDeleted) {
    filter.isDeleted = false;
    filter.status = 'published';
  }

  if (tag) {
    filter.tags = tag.toLowerCase().trim();
  }

  if (author) {
    filter.author = author;
  }

  if (search) {
    // Safe text or regex search
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { title: { $regex: escapedSearch, $options: 'i' } },
      { content: { $regex: escapedSearch, $options: 'i' } },
      { tags: { $in: [new RegExp(escapedSearch, 'i')] } },
    ];
  }

  const skip = (page - 1) * limit;

  const [posts, total] = await Promise.all([
    Post.find(filter)
      .select('-content')
      .sort({ publishedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate({ path: 'author', select: 'username avatar', transform: sanitizePublicUser })
      .populate('commentsCount')
      .lean({ virtuals: true }),
    Post.countDocuments(filter),
  ]);

  return {
    items: posts,
    pagination: {
      total,
      page,
      limit,
    },
  };
};

/**
 * Get post by slug or ID
 */
const getPostBySlugOrId = async (identifier, includeDeleted = false, user = null) => {
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(identifier);
  const query = isObjectId ? { _id: identifier } : { slug: identifier };

  if (!includeDeleted) {
    query.isDeleted = false;
    query.$or = user
      ? [{ status: 'published' }, { status: 'scheduled', author: user._id }]
      : [{ status: 'published' }];
  }

  const post = await Post.findOne(query)
    .populate({ path: 'author', select: 'username avatar bio', transform: sanitizePublicUser })
    .populate('commentsCount');

  if (!post) {
    const error = new Error('Post not found');
    error.statusCode = 404;
    error.code = 'POST_NOT_FOUND';
    throw error;
  }

  return post;
};

/**
 * Update existing post
 */
const updatePost = async (postId, updateData, user, req) => {
  const post = await Post.findById(postId);

  if (!post || post.isDeleted) {
    const error = new Error('Post not found');
    error.statusCode = 404;
    error.code = 'POST_NOT_FOUND';
    throw error;
  }

  // Authorization check (BOLA / IDOR protection)
  const isOwner = post.author.toString() === user._id.toString();
  const isAdmin = user.role === ROLES.ADMIN;
  if (!isOwner && !isAdmin) {
    const error = new Error('You do not have permission to edit this post');
    error.statusCode = 403;
    error.code = 'FORBIDDEN';
    throw error;
  }

  const oldCover = post.coverImage;
  const coverChanging = updateData.coverDataUrl !== undefined || (updateData.coverImage !== undefined && updateData.coverImage !== oldCover);
  const oldCoverManaged = coverChanging && await isManagedCover(oldCover, post.author);

  // Preserve the current published state before applying an edit.
  // A deliberately removed managed cover should not be newly retained by this snapshot.
  const latestVersion = await PostVersion.findOne({ post: post._id }).sort({ versionNumber: -1 }).select('versionNumber').lean();
  await PostVersion.create({
    post: post._id,
    author: post.author,
    title: post.title,
    content: post.content,
    excerpt: post.excerpt,
    tags: post.tags,
    coverImage: oldCoverManaged ? '' : post.coverImage,
    seoTitle: post.seoTitle,
    seoDescription: post.seoDescription,
    canonicalUrl: post.canonicalUrl,
    noIndex: post.noIndex,
    versionNumber: (latestVersion?.versionNumber || 0) + 1,
  });

  // Update slug if title was modified
  if (updateData.title && updateData.title !== post.title) {
    post.slug = await createUniqueSlug(Post, updateData.title, post._id);
    post.title = updateData.title;
  }

  if (updateData.content !== undefined) {
    post.content = updateData.content;
    post.excerpt = updateData.excerpt !== undefined
      ? updateData.excerpt
      : htmlToText(updateData.content).slice(0, 160) + '...';
  } else if (updateData.excerpt !== undefined) {
    post.excerpt = updateData.excerpt;
  }

  if (updateData.tags !== undefined) {
    post.tags = updateData.tags.map((t) => t.toLowerCase().trim());
  }

  if (updateData.coverImage !== undefined) {
    post.coverImage = updateData.coverImage;
  }

  if (updateData.scheduledAt !== undefined) {
    const scheduleDate = updateData.scheduledAt ? new Date(updateData.scheduledAt) : null;
    if (scheduleDate && (!Number.isFinite(scheduleDate.getTime()) || scheduleDate <= new Date())) {
      const error = new Error('Scheduled publishing time must be in the future');
      error.statusCode = 400;
      error.code = 'INVALID_SCHEDULE_TIME';
      throw error;
    }
    const wasPublished = post.status === 'published' && Boolean(post.publishedAt);
    post.scheduledAt = scheduleDate;
    post.status = scheduleDate ? 'scheduled' : 'published';
    if (scheduleDate) post.publishedAt = null;
    else if (!wasPublished) post.publishedAt = new Date();
  }

  for (const field of ['seoTitle', 'seoDescription', 'canonicalUrl', 'noIndex']) {
    if (updateData[field] !== undefined) post[field] = updateData[field];
  }

  if (updateData.coverDataUrl !== undefined) post.coverImage = await createCover(updateData.coverDataUrl, post.author);
  await post.save();
  if (oldCoverManaged && oldCover !== post.coverImage) await releaseCover(oldCover, post.author);
  await post.populate({ path: 'author', select: 'username avatar', transform: sanitizePublicUser });

  if (req) {
    recordActivity({
      action: ACTIVITY_TYPES.POST_UPDATE,
      resourceType: 'POST',
      resourceId: post._id.toString(),
      details: { title: post.title },
      req,
    });
  }

  return post;
};

/**
 * Soft delete post
 */
const deletePost = async (postId, user, req) => {
  const post = await Post.findById(postId);

  if (!post || post.isDeleted) {
    const error = new Error('Post not found');
    error.statusCode = 404;
    error.code = 'POST_NOT_FOUND';
    throw error;
  }

  // Ownership verification
  const isOwner = post.author.toString() === user._id.toString();
  const isAdmin = user.role === ROLES.ADMIN;
  if (!isOwner && !isAdmin) {
    const error = new Error('You do not have permission to delete this post');
    error.statusCode = 403;
    error.code = 'FORBIDDEN';
    throw error;
  }

  // Perform soft delete
  post.isDeleted = true;
  post.deletedAt = new Date();
  await post.save();

  // Also soft delete all associated comments
  await Comment.updateMany({ post: post._id }, { $set: { isDeleted: true, deletedAt: new Date() } });

  if (req) {
    recordActivity({
      action: ACTIVITY_TYPES.POST_DELETE,
      resourceType: 'POST',
      resourceId: post._id.toString(),
      details: { title: post.title },
      req,
    });
  }

  return { message: 'Post successfully deleted' };
};

/**
 * Restore soft-deleted post (Admin only)
 */
const restorePost = async (postId, user, req) => {
  if (user.role !== ROLES.ADMIN) {
    const error = new Error('Only administrators can restore deleted posts');
    error.statusCode = 403;
    error.code = 'FORBIDDEN';
    throw error;
  }

  const post = await Post.findById(postId);
  if (!post) {
    const error = new Error('Post not found');
    error.statusCode = 404;
    error.code = 'POST_NOT_FOUND';
    throw error;
  }

  post.isDeleted = false;
  post.deletedAt = null;
  await post.save();

  // Restore comments
  await Comment.updateMany({ post: post._id }, { $set: { isDeleted: false, deletedAt: null } });

  if (req) {
    recordActivity({
      action: ACTIVITY_TYPES.POST_RESTORE,
      resourceType: 'POST',
      resourceId: post._id.toString(),
      details: { title: post.title },
      req,
    });
  }

  return post;
};

module.exports = {
  createPost,
  getPosts,
  getPostBySlugOrId,
  updatePost,
  deletePost,
  restorePost,
};
